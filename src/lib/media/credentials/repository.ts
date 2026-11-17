/**
 * Reads of the capability credential pool (spec §5.11).
 *
 * Every listing here selects an explicit column list that leaves out `key_enc` and the
 * HMAC fingerprint: the only way to get a secret back is `openCapabilityCredential`, which
 * the gateway and the probes call and nothing else should.
 */

import { open } from '@/lib/crypto';
import { queryAll, queryOne } from '@/lib/db';
import type { SqliteValue } from '@/lib/db';
import { SORT_SQL } from '@/lib/provider-credentials/repository';
import type { CredentialSortKey } from '@/lib/provider-credentials/repository';
import type { CredentialStub } from '@/lib/provider-credentials/selection';
import {
  LIST_LIMIT_DEFAULT,
  LIST_LIMIT_MAX,
  LIST_OFFSET_MAX,
} from '@/lib/provider-credentials/validation';
import { CapabilityNotFoundError, ProviderValidationError } from '../errors';
import type { CapabilityCredentialRow } from '../types';

/** A credential row without its ciphertext and fingerprint: safe to hand to a DTO mapper. */
export type CapabilityCredentialListRow = Omit<
  CapabilityCredentialRow,
  'key_enc' | 'key_fingerprint'
>;

const LIST_COLUMNS =
  'id, provider_id, label, key_hint, enabled, position, health, consecutive_failures, ' +
  'cooldown_until, last_status, last_error, last_checked_at, last_check_latency_ms, ' +
  'last_check_outcome, last_used_at, last_success_at, last_failure_at, success_count, ' +
  'failure_count, note, expires_at, rpm_limit, created_at, updated_at';

/** `status` filters of the credential list (spec §7.3). */
export const CAPABILITY_CREDENTIAL_STATUSES = [
  'available',
  'cooling',
  'invalid',
  'exhausted',
  'disabled',
  'expired',
  'failed',
] as const;

/** One of {@link CAPABILITY_CREDENTIAL_STATUSES}. */
export type CapabilityCredentialStatus = (typeof CAPABILITY_CREDENTIAL_STATUSES)[number];

/** Narrow an untrusted value to a credential status filter. */
export function isCapabilityCredentialStatus(value: unknown): value is CapabilityCredentialStatus {
  return (
    typeof value === 'string' &&
    (CAPABILITY_CREDENTIAL_STATUSES as readonly string[]).includes(value)
  );
}

/* ------------------------------------------------------------------ conditions */

const POOL_COUNT_KEYS = [
  'enabled',
  'disabled',
  'expired',
  'serviceable',
  'available',
  'healthy',
  'cooling',
  'downCooling',
  'awaitingRecheck',
  'invalid',
  'exhausted',
  'failed',
] as const;

type PoolConditionName = (typeof POOL_COUNT_KEYS)[number] | CapabilityCredentialStatus;

interface Condition {
  sql: string;
  params: SqliteValue[];
}

function allOf(...parts: Condition[]): Condition {
  return {
    sql: parts.map((part) => `(${part.sql})`).join(' AND '),
    params: parts.flatMap((part) => part.params),
  };
}

function negate(part: Condition): Condition {
  return { sql: `NOT (${part.sql})`, params: part.params };
}

/**
 * The one definition of every pool state. The list filters, the list summary and the
 * admin's per-upstream counters are all built from these, so a credential can never be
 * "available" in one number and "cooling" in the next.
 */
function poolConditions(now: number): Record<PoolConditionName, Condition> {
  const enabled: Condition = { sql: 'enabled = 1', params: [] };
  const unexpired: Condition = { sql: 'expires_at IS NULL OR expires_at > ?', params: [now] };
  const cooling: Condition = {
    sql: 'cooldown_until IS NOT NULL AND cooldown_until > ?',
    params: [now],
  };
  const persistentBad: Condition = { sql: "health IN ('invalid', 'exhausted')", params: [] };
  const serviceable = allOf(enabled, unexpired);
  return {
    enabled,
    disabled: { sql: 'enabled = 0', params: [] },
    expired: { sql: 'enabled = 1 AND expires_at IS NOT NULL AND expires_at <= ?', params: [now] },
    serviceable,
    cooling: allOf(serviceable, cooling),
    available: allOf(serviceable, negate(cooling)),
    healthy: allOf(serviceable, negate(persistentBad), negate(cooling)),
    downCooling: allOf(serviceable, persistentBad, cooling),
    awaitingRecheck: allOf(serviceable, persistentBad, negate(cooling)),
    invalid: { sql: "health = 'invalid'", params: [] },
    exhausted: { sql: "health = 'exhausted'", params: [] },
    // `rate_limited` is deliberately absent: a 429 heals itself, and deleting those keys
    // would destroy good credentials for good.
    failed: { sql: "health IN ('invalid', 'exhausted', 'error')", params: [] },
  };
}

/* ------------------------------------------------------------------ pool counts */

/**
 * Counters of one upstream's pool. The shape matches `ReadinessCounts` where they overlap
 * (`serviceable`, `healthy`, `cooling`, `downCooling`, `awaitingRecheck`): the two persistent
 * buckets of RV-2 add up to every `invalid` / `exhausted` serviceable credential.
 */
export interface CapabilityPoolCounts {
  total: number;
  enabled: number;
  disabled: number;
  /** Enabled but past `expires_at`. */
  expired: number;
  /** Enabled and unexpired: the ones traffic may use. */
  serviceable: number;
  /** Serviceable and outside any cooldown. */
  available: number;
  /** Serviceable, not persistently bad, not cooling. */
  healthy: number;
  /** Serviceable with an unexpired cooldown, whatever its health. */
  cooling: number;
  /** Serviceable `invalid` / `exhausted` and still inside the cooldown. */
  downCooling: number;
  /** Serviceable `invalid` / `exhausted` with the cooldown over: waiting for one real success. */
  awaitingRecheck: number;
  /** `health = 'invalid'`, whether or not the credential is enabled. */
  invalid: number;
  exhausted: number;
  /** `invalid`, `exhausted` or `error`: what "clear the failed ones" removes. */
  failed: number;
}

/** The counters of a pool with no credential. */
export function emptyPoolCounts(): CapabilityPoolCounts {
  return {
    total: 0,
    enabled: 0,
    disabled: 0,
    expired: 0,
    serviceable: 0,
    available: 0,
    healthy: 0,
    cooling: 0,
    downCooling: 0,
    awaitingRecheck: 0,
    invalid: 0,
    exhausted: 0,
    failed: 0,
  };
}

/**
 * Pool counters of every upstream (or just one) in a single aggregate query, so the admin
 * list never pays one query per upstream.
 */
export function summarizePools(
  now: number = Date.now(),
  providerId?: string,
): Map<string, CapabilityPoolCounts> {
  const conditions = poolConditions(now);
  const params: SqliteValue[] = [];
  const columns = POOL_COUNT_KEYS.map((key) => {
    const condition = conditions[key];
    params.push(...condition.params);
    return `COALESCE(SUM(CASE WHEN ${condition.sql} THEN 1 ELSE 0 END), 0) AS ${key}`;
  });
  const scope = providerId === undefined ? '' : ' WHERE provider_id = ?';
  if (providerId !== undefined) params.push(providerId);
  const rows = queryAll<Record<string, number | string>>(
    `SELECT provider_id, COUNT(*) AS total, ${columns.join(', ')}
       FROM capability_credentials${scope} GROUP BY provider_id`,
    params,
  );
  return new Map(
    rows.map((row) => {
      const counts = emptyPoolCounts();
      counts.total = Number(row.total);
      for (const key of POOL_COUNT_KEYS) counts[key] = Number(row[key]);
      return [String(row.provider_id), counts];
    }),
  );
}

/** Pool counters of one upstream (all zero when it has no credential). */
export function summarizePool(providerId: string, now: number = Date.now()): CapabilityPoolCounts {
  return summarizePools(now, providerId).get(providerId) ?? emptyPoolCounts();
}

/* ------------------------------------------------------------------ single rows */

/** One credential by id, whichever upstream it belongs to (probes and bookkeeping). */
export function getCredential(id: string): CapabilityCredentialListRow | undefined {
  return queryOne<CapabilityCredentialListRow>(
    `SELECT ${LIST_COLUMNS} FROM capability_credentials WHERE id = ?`,
    [id],
  );
}

/**
 * One credential of one upstream.
 *
 * @throws CapabilityNotFoundError when it does not exist or belongs to another upstream.
 */
export function requireCredential(providerId: string, id: string): CapabilityCredentialListRow {
  const row = queryOne<CapabilityCredentialListRow>(
    `SELECT ${LIST_COLUMNS} FROM capability_credentials WHERE id = ? AND provider_id = ?`,
    [id, providerId],
  );
  if (!row) throw new CapabilityNotFoundError('credential not found');
  return row;
}

/** How many credentials an upstream holds, in any state. */
export function countCredentials(providerId: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM capability_credentials WHERE provider_id = ?',
    [providerId],
  );
  return row ? Number(row.total) : 0;
}

/**
 * Decrypt one credential. **Only the gateway and the probes may call this**: it is the single
 * door through which a plaintext key leaves the database. A disabled or expired credential is
 * still opened on purpose, because a pinned probe or live test must be able to test exactly
 * that; the gateway never reaches one, since selection filters them out.
 *
 * @throws CapabilityNotFoundError when the credential was deleted in the meantime.
 * @throws EncryptionError when the stored ciphertext cannot be decrypted.
 */
export function openCapabilityCredential(id: string): string {
  const row = queryOne<{ key_enc: string }>(
    'SELECT key_enc FROM capability_credentials WHERE id = ?',
    [id],
  );
  if (!row) throw new CapabilityNotFoundError('credential not found');
  return open(row.key_enc);
}

type StubSource = Pick<
  CapabilityCredentialListRow,
  'id' | 'position' | 'cooldown_until' | 'health' | 'consecutive_failures' | 'rpm_limit'
>;

/** What the picker needs of a credential: never the ciphertext. */
export function toCredentialStub(row: StubSource): CredentialStub {
  return {
    id: row.id,
    position: Number(row.position),
    cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
    health: row.health,
    consecutiveFailures: Number(row.consecutive_failures),
    rpmLimit: row.rpm_limit === null || row.rpm_limit === undefined ? null : Number(row.rpm_limit),
  };
}

/* ------------------------------------------------------------------ listing */

export interface ListCapabilityCredentialsOptions {
  status?: string | null;
  /** Substring of the label, the masked key or the note. */
  q?: string | null;
  sort?: string | null;
  order?: string | null;
  limit?: number | string | null;
  offset?: number | string | null;
  now?: number;
}

/** A page of one upstream's credentials, with the pool's counters. */
export interface ListCapabilityCredentialsResult {
  data: CapabilityCredentialListRow[];
  /** Rows matching the filters, whatever the page. */
  total: number;
  /** Counters of the whole pool, independent of the filters. */
  summary: CapabilityPoolCounts;
}

const NULLABLE_SORTS: ReadonlySet<string> = new Set([
  'lastUsed',
  'lastChecked',
  'latency',
  'expires',
]);

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function parseIntegerOption(
  value: number | string | null | undefined,
  field: string,
  range: { min: number; max: number },
): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < range.min || parsed > range.max) {
    throw new ProviderValidationError(
      `${field} must be an integer between ${range.min} and ${range.max}`,
      field,
    );
  }
  return parsed;
}

function parseSort(value: string | null | undefined): CredentialSortKey {
  if (value === undefined || value === null || value === '') return 'priority';
  if (Object.prototype.hasOwnProperty.call(SORT_SQL, value)) return value as CredentialSortKey;
  throw new ProviderValidationError(
    `sort must be one of ${Object.keys(SORT_SQL).join(', ')}`,
    'sort',
  );
}

function parseOrder(value: string | null | undefined): 'ASC' | 'DESC' {
  if (value === undefined || value === null || value === '' || value === 'asc') return 'ASC';
  if (value === 'desc') return 'DESC';
  throw new ProviderValidationError('order must be asc or desc', 'order');
}

/**
 * Validate a `status` filter; `null` means "no filter".
 *
 * @throws ProviderValidationError for a value outside {@link CAPABILITY_CREDENTIAL_STATUSES}.
 */
export function parseCredentialStatus(
  value: string | null | undefined,
): CapabilityCredentialStatus | null {
  if (value === undefined || value === null || value === '') return null;
  if (isCapabilityCredentialStatus(value)) return value;
  throw new ProviderValidationError(
    `status must be one of ${CAPABILITY_CREDENTIAL_STATUSES.join(', ')}`,
    'status',
  );
}

function buildFilter(
  providerId: string,
  options: { status?: string | null; q?: string | null },
  now: number,
): Condition {
  const parts: Condition[] = [{ sql: 'provider_id = ?', params: [providerId] }];
  const status = parseCredentialStatus(options.status);
  if (status) parts.push(poolConditions(now)[status]);
  const search = typeof options.q === 'string' ? options.q.trim() : '';
  if (search.length > 0) {
    const pattern = `%${escapeLike(search.slice(0, 100))}%`;
    parts.push({
      sql: "label LIKE ? ESCAPE '\\' OR key_hint LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\'",
      params: [pattern, pattern, pattern],
    });
  }
  return allOf(...parts);
}

/** Ids of the credentials matching a status, in priority order (bulk `scope`). */
export function listCredentialIdsByStatus(
  providerId: string,
  status: CapabilityCredentialStatus,
  now: number = Date.now(),
): string[] {
  const where = buildFilter(providerId, { status }, now);
  return queryAll<{ id: string }>(
    `SELECT id FROM capability_credentials WHERE ${where.sql} ORDER BY position ASC, id ASC`,
    where.params,
  ).map((row) => row.id);
}

/** The rows of `ids` that live in this upstream, keyed by id. */
export function listCredentialsByIds(
  providerId: string,
  ids: readonly string[],
): Map<string, CapabilityCredentialListRow> {
  const found = new Map<string, CapabilityCredentialListRow>();
  if (ids.length === 0) return found;
  const marks = ids.map(() => '?').join(', ');
  const rows = queryAll<CapabilityCredentialListRow>(
    `SELECT ${LIST_COLUMNS} FROM capability_credentials
      WHERE provider_id = ? AND id IN (${marks})`,
    [providerId, ...ids],
  );
  rows.forEach((row) => found.set(row.id, row));
  return found;
}

/**
 * Filtered, sorted page of one upstream's pool plus the whole pool's counters. Never
 * decrypts: the mask is stored.
 *
 * @throws ProviderValidationError for a bad `status`, `sort`, `order`, `limit` or `offset`.
 */
export function listCredentials(
  providerId: string,
  options: ListCapabilityCredentialsOptions = {},
): ListCapabilityCredentialsResult {
  const now = options.now ?? Date.now();
  const limitRange = { min: 1, max: LIST_LIMIT_MAX };
  const offsetRange = { min: 0, max: LIST_OFFSET_MAX };
  const limit = parseIntegerOption(options.limit, 'limit', limitRange) ?? LIST_LIMIT_DEFAULT;
  const offset = parseIntegerOption(options.offset, 'offset', offsetRange) ?? 0;
  const sort = parseSort(options.sort);
  const direction = parseOrder(options.order);
  const where = buildFilter(providerId, options, now);
  const expression = SORT_SQL[sort];
  const nulls = NULLABLE_SORTS.has(sort) ? `${expression} IS NULL, ` : '';
  const rows = queryAll<CapabilityCredentialListRow>(
    `SELECT ${LIST_COLUMNS} FROM capability_credentials WHERE ${where.sql}
      ORDER BY ${nulls}${expression} ${direction}, id ${direction} LIMIT ? OFFSET ?`,
    [...where.params, limit, offset],
  );
  const total = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM capability_credentials WHERE ${where.sql}`,
    where.params,
  );
  return {
    data: rows,
    total: total ? Number(total.total) : 0,
    summary: summarizePool(providerId, now),
  };
}
