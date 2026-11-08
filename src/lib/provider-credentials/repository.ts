import { open } from '@/lib/crypto';
import { queryAll, queryOne } from '@/lib/db';
import type {
  CredentialAvailability,
  CredentialExpiry,
  CredentialFailureBreakdown,
  CredentialHealth,
  CredentialPublic,
  CredentialSummary,
} from '@/lib/types';
import {
  CredentialNotFoundError,
  CredentialValidationError,
  EXPIRY_SOON_DAYS,
  FILTER_SCOPE_MAX,
  LIST_LIMIT_DEFAULT,
  LIST_LIMIT_MAX,
  LIST_OFFSET_MAX,
} from './validation';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Health values that make an enabled credential need the operator's attention. */
export const ATTENTION_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted'];
/** Health values the `problem` filter lists. */
export const PROBLEM_HEALTH: readonly CredentialHealth[] = [
  'invalid',
  'exhausted',
  'rate_limited',
  'error',
];
/**
 * Health values that make a key "failed": dead, out of credit, or the probe could not
 * reach the provider.
 *
 * `rate_limited` is deliberately absent: a 429 heals itself within 30 s - 2 h, and
 * deleting those keys would destroy good credentials for good.
 */
export const FAILED_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted', 'error'];

export interface CredentialRow {
  id: string;
  provider_id: string;
  label: string;
  key_enc: string;
  key_hint: string;
  key_fingerprint: string;
  enabled: number;
  position: number;
  health: CredentialHealth;
  consecutive_failures: number;
  cooldown_until: number | null;
  last_status: number | null;
  last_error: string | null;
  last_checked_at: number | null;
  last_check_latency_ms: number | null;
  last_used_at: number | null;
  last_success_at: number | null;
  last_failure_at: number | null;
  success_count: number;
  failure_count: number;
  created_at: number;
  updated_at: number;
  note: string | null;
  expires_at: number | null;
  rpm_limit: number | null;
  patrol_invalid_streak: number;
}

function isoOrNull(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : new Date(Number(value)).toISOString();
}

function numberOrNull(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** `disabled` beats `expired` beats `cooling`: the first reason a key sits out wins. */
export function deriveAvailability(
  enabled: boolean,
  cooldownUntil: number | null,
  now: number,
  expiresAt: number | null = null,
): CredentialAvailability {
  if (!enabled) return 'disabled';
  if (expiresAt !== null && expiresAt <= now) return 'expired';
  return cooldownUntil !== null && cooldownUntil > now ? 'cooling' : 'available';
}

export function deriveExpiry(expiresAt: number | null, now: number): CredentialExpiry {
  if (expiresAt === null) return 'none';
  if (expiresAt <= now) return 'expired';
  return expiresAt - now <= EXPIRY_SOON_DAYS * DAY_MS ? 'soon' : 'ok';
}

export function toCredentialPublic(row: CredentialRow, now: number = Date.now()): CredentialPublic {
  const enabled = Number(row.enabled) === 1;
  const cooldownUntil = numberOrNull(row.cooldown_until);
  const expiresAt = numberOrNull(row.expires_at);
  return {
    id: row.id,
    providerId: row.provider_id,
    label: row.label,
    maskedKey: row.key_hint,
    enabled,
    health: row.health,
    availability: deriveAvailability(enabled, cooldownUntil, now, expiresAt),
    cooldownUntil: isoOrNull(cooldownUntil),
    consecutiveFailures: Number(row.consecutive_failures),
    lastStatus: numberOrNull(row.last_status),
    lastError: row.last_error,
    lastCheckedAt: isoOrNull(row.last_checked_at),
    lastCheckLatencyMs: numberOrNull(row.last_check_latency_ms),
    lastUsedAt: isoOrNull(row.last_used_at),
    lastSuccessAt: isoOrNull(row.last_success_at),
    lastFailureAt: isoOrNull(row.last_failure_at),
    successCount: Number(row.success_count),
    failureCount: Number(row.failure_count),
    position: Number(row.position),
    note: row.note ?? null,
    expiresAt: isoOrNull(expiresAt),
    expiry: deriveExpiry(expiresAt, now),
    rpmLimit: numberOrNull(row.rpm_limit),
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  };
}

export function findCredentialRow(id: string): CredentialRow | undefined {
  return queryOne<CredentialRow>('SELECT * FROM provider_credentials WHERE id = ?', [id]);
}

export function getCredentialRow(providerId: string, id: string): CredentialRow | undefined {
  return queryOne<CredentialRow>(
    'SELECT * FROM provider_credentials WHERE id = ? AND provider_id = ?',
    [id, providerId],
  );
}

/** One credential of a provider; `null` when it does not belong to that provider. */
export function getCredential(providerId: string, id: string): CredentialPublic | null {
  const row = getCredentialRow(providerId, id);
  return row ? toCredentialPublic(row) : null;
}

export function requireCredentialRow(providerId: string, id: string): CredentialRow {
  const row = getCredentialRow(providerId, id);
  if (!row) throw new CredentialNotFoundError();
  return row;
}

export function providerExists(providerId: string): boolean {
  return queryOne('SELECT 1 AS present FROM providers WHERE id = ?', [providerId]) !== undefined;
}

export function requireProvider(providerId: string): void {
  if (!providerExists(providerId)) throw new CredentialNotFoundError('provider not found');
}

export function countCredentials(providerId: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM provider_credentials WHERE provider_id = ?',
    [providerId],
  );
  return row ? Number(row.total) : 0;
}

/** Number of enabled credentials; the "can this provider serve at all" test. */
export function countEnabledCredentials(providerId: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM provider_credentials WHERE provider_id = ? AND enabled = 1',
    [providerId],
  );
  return row ? Number(row.total) : 0;
}

/* ---------------------------------------------------------------- summaries */

interface SummaryRow {
  provider_id: string;
  total: number;
  enabled: number;
  cooling: number;
  attention: number;
  usable: number;
  expiring: number;
  expired: number;
}

/** Raw pool counters; see `PoolHealth` for how they are read. */
export interface PoolCounts {
  total: number;
  enabled: number;
  usable: number;
  cooling: number;
  attention: number;
  expiring: number;
  expired: number;
}

/**
 * One aggregate for every pool counter. `usable` is computed with a single `CASE` (not by
 * subtracting other counters): `cooling`, `attention` and `expired` overlap.
 * Placeholders, in order: now (cooling), now, now (usable), now, soon (expiring), now.
 */
const SUMMARY_SQL = `
  SELECT provider_id,
         COUNT(*) AS total,
         COALESCE(SUM(enabled), 0) AS enabled,
         COALESCE(SUM(CASE WHEN enabled = 1 AND cooldown_until > ? THEN 1 ELSE 0 END), 0) AS cooling,
         COALESCE(SUM(CASE WHEN enabled = 1 AND health IN ('invalid', 'exhausted')
                           THEN 1 ELSE 0 END), 0) AS attention,
         COALESCE(SUM(CASE WHEN enabled = 1
                            AND (expires_at IS NULL OR expires_at > ?)
                            AND (cooldown_until IS NULL OR cooldown_until <= ?)
                            AND health NOT IN ('invalid', 'exhausted')
                           THEN 1 ELSE 0 END), 0) AS usable,
         COALESCE(SUM(CASE WHEN enabled = 1 AND expires_at > ? AND expires_at <= ?
                           THEN 1 ELSE 0 END), 0) AS expiring,
         COALESCE(SUM(CASE WHEN enabled = 1 AND expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired
    FROM provider_credentials`;

function summaryParams(now: number): number[] {
  return [now, now, now, now, now + EXPIRY_SOON_DAYS * DAY_MS, now];
}

export function emptySummary(): CredentialSummary {
  return { total: 0, enabled: 0, available: 0, cooling: 0, attention: 0, disabled: 0 };
}

export function emptyPoolCounts(): PoolCounts {
  return { total: 0, enabled: 0, usable: 0, cooling: 0, attention: 0, expiring: 0, expired: 0 };
}

function summaryFromRow(row: SummaryRow): CredentialSummary {
  const total = Number(row.total);
  const enabled = Number(row.enabled);
  const cooling = Number(row.cooling);
  return {
    total,
    enabled,
    available: Math.max(0, enabled - cooling),
    cooling,
    attention: Number(row.attention),
    disabled: total - enabled,
  };
}

function countsFromRow(row: SummaryRow): PoolCounts {
  return {
    total: Number(row.total),
    enabled: Number(row.enabled),
    usable: Number(row.usable),
    cooling: Number(row.cooling),
    attention: Number(row.attention),
    expiring: Number(row.expiring),
    expired: Number(row.expired),
  };
}

function readSummaryRows(now: number, providerId?: string): SummaryRow[] {
  const scope = providerId === undefined ? '' : ' WHERE provider_id = ?';
  const params: (string | number)[] = summaryParams(now);
  if (providerId !== undefined) params.push(providerId);
  return queryAll<SummaryRow>(`${SUMMARY_SQL}${scope} GROUP BY provider_id`, params);
}

/** Pool counters of one provider. */
export function summarizeCredentials(
  providerId: string,
  now: number = Date.now(),
): CredentialSummary {
  const row = readSummaryRows(now, providerId)[0];
  return row ? summaryFromRow(row) : emptySummary();
}

/** Pool counters of every provider in one aggregate query (no per-provider N+1). */
export function summarizeAllCredentials(now: number = Date.now()): Map<string, CredentialSummary> {
  return new Map(readSummaryRows(now).map((row) => [row.provider_id, summaryFromRow(row)]));
}

/** Operator-facing counters (usable / expiring / expired) of every provider, one query. */
export function countAllPools(now: number = Date.now()): Map<string, PoolCounts> {
  return new Map(readSummaryRows(now).map((row) => [row.provider_id, countsFromRow(row)]));
}

export function countPool(providerId: string, now: number = Date.now()): PoolCounts {
  const row = readSummaryRows(now, providerId)[0];
  return row ? countsFromRow(row) : emptyPoolCounts();
}

/** `key_hint` of the first credential by priority, per provider. */
export function primaryHints(): Map<string, string> {
  const rows = queryAll<{ provider_id: string; key_hint: string }>(
    `SELECT provider_id, key_hint FROM provider_credentials c
      WHERE id = (SELECT id FROM provider_credentials
                   WHERE provider_id = c.provider_id
                   ORDER BY position ASC, id ASC LIMIT 1)`,
  );
  return new Map(rows.map((row) => [row.provider_id, row.key_hint]));
}

/* ------------------------------------------------------------------ listing */

export type CredentialStatusFilter =
  | 'all'
  | 'enabled'
  | 'disabled'
  | 'healthy'
  | 'problem'
  | 'failed'
  | 'cooling'
  | 'attention'
  | 'expiring'
  | 'expired';

export const CREDENTIAL_STATUS_FILTERS: readonly CredentialStatusFilter[] = [
  'all',
  'enabled',
  'disabled',
  'healthy',
  'problem',
  'failed',
  'cooling',
  'attention',
  'expiring',
  'expired',
];

export type CredentialSortKey =
  | 'priority'
  | 'label'
  | 'health'
  | 'lastUsed'
  | 'lastChecked'
  | 'latency'
  | 'failures'
  | 'expires'
  | 'created';

/**
 * Request value -> fixed SQL expression. The request never reaches the SQL text: it only
 * selects a key of this table (anything else is rejected before a query is built).
 */
export const SORT_SQL: Readonly<Record<CredentialSortKey, string>> = {
  priority: 'position',
  label: 'label COLLATE NOCASE',
  // Most urgent first when ascending.
  health:
    "CASE health WHEN 'invalid' THEN 0 WHEN 'exhausted' THEN 1 WHEN 'error' THEN 2 " +
    "WHEN 'rate_limited' THEN 3 WHEN 'unknown' THEN 4 ELSE 5 END",
  lastUsed: 'last_used_at',
  lastChecked: 'last_checked_at',
  latency: 'last_check_latency_ms',
  failures: 'failure_count',
  expires: 'expires_at',
  created: 'created_at',
};
const NULLABLE_SORTS: ReadonlySet<CredentialSortKey> = new Set([
  'lastUsed',
  'lastChecked',
  'latency',
  'expires',
]);

export const CREDENTIAL_SORT_KEYS = Object.keys(SORT_SQL) as CredentialSortKey[];

export interface ListCredentialsOptions {
  search?: string | null;
  status?: string | null;
  limit?: number | string | null;
  cursor?: string | null;
  sort?: string | null;
  order?: string | null;
  offset?: number | string | null;
  now?: number;
}

export interface ListCredentialsResult {
  data: CredentialPublic[];
  /** Keyset cursor; only for `sort=priority` ascending without an `offset`. */
  nextCursor: string | null;
  /** Rows matching the filters, whatever the page. */
  total: number;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function parseLimit(value: ListCredentialsOptions['limit']): number {
  if (value === undefined || value === null || value === '') return LIST_LIMIT_DEFAULT;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > LIST_LIMIT_MAX) {
    throw new CredentialValidationError(`limit must be an integer between 1 and ${LIST_LIMIT_MAX}`);
  }
  return parsed;
}

function parseOffset(value: ListCredentialsOptions['offset']): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > LIST_OFFSET_MAX) {
    throw new CredentialValidationError(
      `offset must be an integer between 0 and ${LIST_OFFSET_MAX}`,
    );
  }
  return parsed;
}

function parseSort(value: string | null | undefined): CredentialSortKey {
  if (value === undefined || value === null || value === '') return 'priority';
  if (Object.prototype.hasOwnProperty.call(SORT_SQL, value)) return value as CredentialSortKey;
  throw new CredentialValidationError(`sort must be one of ${CREDENTIAL_SORT_KEYS.join(', ')}`);
}

function parseOrder(value: string | null | undefined): 'ASC' | 'DESC' {
  if (value === undefined || value === null || value === '' || value === 'asc') return 'ASC';
  if (value === 'desc') return 'DESC';
  throw new CredentialValidationError('order must be asc or desc');
}

export function parseStatus(value: string | null | undefined): CredentialStatusFilter {
  if (value === undefined || value === null || value === '') return 'all';
  if ((CREDENTIAL_STATUS_FILTERS as readonly string[]).includes(value)) {
    return value as CredentialStatusFilter;
  }
  throw new CredentialValidationError(
    `status must be one of ${CREDENTIAL_STATUS_FILTERS.join(', ')}`,
  );
}

function healthList(values: readonly string[]): string {
  return `health IN (${values.map((value) => `'${value}'`).join(', ')})`;
}

type SqlValue = string | number;

interface Condition {
  sql: string;
  params: SqlValue[];
}

/** SQL fragment (and its bound parameters) for one status filter. */
function statusCondition(status: CredentialStatusFilter, now: number): Condition | null {
  const soon = now + EXPIRY_SOON_DAYS * DAY_MS;
  switch (status) {
    case 'enabled':
      return { sql: 'enabled = 1', params: [] };
    case 'disabled':
      return { sql: 'enabled = 0', params: [] };
    case 'problem':
      return { sql: healthList(PROBLEM_HEALTH), params: [] };
    case 'failed':
      // Deliberately not `enabled = 1`: a dead key the patrol switched off is exactly the
      // kind an operator wants to clear out.
      return { sql: healthList(FAILED_HEALTH), params: [] };
    case 'attention':
      return { sql: `enabled = 1 AND ${healthList(ATTENTION_HEALTH)}`, params: [] };
    case 'cooling':
      return { sql: 'enabled = 1 AND cooldown_until > ?', params: [now] };
    case 'expiring':
      return { sql: 'enabled = 1 AND expires_at > ? AND expires_at <= ?', params: [now, soon] };
    case 'expired':
      return { sql: 'enabled = 1 AND expires_at <= ?', params: [now] };
    case 'healthy':
      return {
        sql:
          'enabled = 1 AND (cooldown_until IS NULL OR cooldown_until <= ?) ' +
          `AND (expires_at IS NULL OR expires_at > ?) AND NOT ${healthList(ATTENTION_HEALTH)}`,
        params: [now, now],
      };
    default:
      return null;
  }
}

export interface FilterOptions {
  search?: string | null;
  status?: string | null;
  now?: number;
}

/** The `WHERE` of a filtered listing; shared by pages, id lists, counts and CSV export. */
function buildFilter(providerId: string, options: FilterOptions): Condition {
  const now = options.now ?? Date.now();
  const conditions = ['provider_id = ?'];
  const params: SqlValue[] = [providerId];
  const filter = statusCondition(parseStatus(options.status), now);
  if (filter) {
    conditions.push(filter.sql);
    params.push(...filter.params);
  }
  const search = typeof options.search === 'string' ? options.search.trim() : '';
  if (search.length > 0) {
    conditions.push("(label LIKE ? ESCAPE '\\' OR key_hint LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(search.slice(0, 100))}%`;
    params.push(pattern, pattern);
  }
  return { sql: conditions.join(' AND '), params };
}

function encodeCursor(row: CredentialRow): string {
  const raw = JSON.stringify([Number(row.position), row.id]);
  return Buffer.from(raw, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { position: number; id: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      Number.isInteger(parsed[0]) &&
      typeof parsed[1] === 'string' &&
      parsed[1].length > 0
    ) {
      return { position: parsed[0] as number, id: parsed[1] };
    }
  } catch {
    // fall through to the validation error below
  }
  throw new CredentialValidationError('cursor is not valid');
}

/** `ORDER BY` for one sort key: nullable columns last, `id` as the stable tie-break. */
function orderClause(sort: CredentialSortKey, direction: 'ASC' | 'DESC'): string {
  const expression = SORT_SQL[sort];
  const nulls = NULLABLE_SORTS.has(sort) ? `${expression} IS NULL, ` : '';
  return `${nulls}${expression} ${direction}, id ${direction}`;
}

/** Rows matching the filters of a listing (no paging). */
export function countFilteredCredentials(providerId: string, options: FilterOptions = {}): number {
  const where = buildFilter(providerId, options);
  const row = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM provider_credentials WHERE ${where.sql}`,
    where.params,
  );
  return row ? Number(row.total) : 0;
}

export interface CredentialIdScope {
  ids: string[];
  total: number;
  /** More rows matched than {@link FILTER_SCOPE_MAX}; `ids` holds the first ones. */
  truncated: boolean;
  /** How the `failed` matches break down; only the `failed` filter pays for this query. */
  breakdown?: CredentialFailureBreakdown;
}

/**
 * `status=failed` counted by kind, with the very same `WHERE` as the list it describes.
 * The three numbers therefore always add up to that list's `total`.
 */
export function countFailureBreakdown(
  providerId: string,
  options: FilterOptions = {},
): CredentialFailureBreakdown {
  const where = buildFilter(providerId, options);
  const row = queryOne<{ invalid: number; exhausted: number; error: number }>(
    `SELECT COALESCE(SUM(CASE WHEN health = 'invalid' THEN 1 ELSE 0 END), 0) AS invalid,
            COALESCE(SUM(CASE WHEN health = 'exhausted' THEN 1 ELSE 0 END), 0) AS exhausted,
            COALESCE(SUM(CASE WHEN health = 'error' THEN 1 ELSE 0 END), 0) AS error
       FROM provider_credentials WHERE ${where.sql}`,
    where.params,
  );
  return {
    invalid: row ? Number(row.invalid) : 0,
    exhausted: row ? Number(row.exhausted) : 0,
    error: row ? Number(row.error) : 0,
  };
}

/** Ids matching the filters, in priority order, capped at the pool limit. */
export function listCredentialIds(
  providerId: string,
  options: FilterOptions = {},
): CredentialIdScope {
  const where = buildFilter(providerId, options);
  const rows = queryAll<{ id: string }>(
    `SELECT id FROM provider_credentials WHERE ${where.sql}
      ORDER BY position ASC, id ASC LIMIT ?`,
    [...where.params, FILTER_SCOPE_MAX + 1],
  );
  const truncated = rows.length > FILTER_SCOPE_MAX;
  const ids = rows.slice(0, FILTER_SCOPE_MAX).map((row) => row.id);
  const total = truncated ? countFilteredCredentials(providerId, options) : ids.length;
  const status = parseStatus(options.status);
  if (status !== 'failed') return { ids, total, truncated };
  return { ids, total, truncated, breakdown: countFailureBreakdown(providerId, options) };
}

/** Full rows matching the filters in priority order (CSV export; capped like id scopes). */
export function listCredentialRows(
  providerId: string,
  options: FilterOptions = {},
): CredentialRow[] {
  const where = buildFilter(providerId, options);
  return queryAll<CredentialRow>(
    `SELECT * FROM provider_credentials WHERE ${where.sql}
      ORDER BY position ASC, id ASC LIMIT ?`,
    [...where.params, FILTER_SCOPE_MAX],
  );
}

/**
 * Paginated listing. `sort=priority` ascending keeps keyset pagination; every other
 * sort pages with `offset`. Never decrypts: the mask is stored.
 *
 * @throws CredentialValidationError for a bad `limit`, `status`, `sort`, `order`,
 *   `offset` or `cursor`.
 */
export function listCredentials(
  providerId: string,
  options: ListCredentialsOptions = {},
): ListCredentialsResult {
  const limit = parseLimit(options.limit);
  const sort = parseSort(options.sort);
  const direction = parseOrder(options.order);
  const offset = parseOffset(options.offset);
  const now = options.now ?? Date.now();
  const where = buildFilter(providerId, options);
  const total = countFilteredCredentials(providerId, options);
  const useCursor = sort === 'priority' && direction === 'ASC' && offset === null;

  if (!useCursor) {
    const rows = queryAll<CredentialRow>(
      `SELECT * FROM provider_credentials WHERE ${where.sql}
        ORDER BY ${orderClause(sort, direction)} LIMIT ? OFFSET ?`,
      [...where.params, limit, offset ?? 0],
    );
    return { data: rows.map((row) => toCredentialPublic(row, now)), nextCursor: null, total };
  }

  const conditions = [where.sql];
  const params = [...where.params];
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    conditions.push('(position > ? OR (position = ? AND id > ?))');
    params.push(cursor.position, cursor.position, cursor.id);
  }
  const rows = queryAll<CredentialRow>(
    `SELECT * FROM provider_credentials WHERE ${conditions.join(' AND ')}
      ORDER BY position ASC, id ASC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = rows.length > limit ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    data: page.map((row) => toCredentialPublic(row, now)),
    nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
    total,
  };
}

/* ------------------------------------------------------------------ secrets */

/** A decrypted credential; lives only on the rotation engine's call stack. */
export interface OpenedCredential {
  id: string;
  providerId: string;
  label: string;
  apiKey: string;
}

/**
 * Decrypt one credential for use (enabled ones only unless `includeDisabled`).
 *
 * @returns `null` when the row vanished or was disabled since it was selected.
 * @throws EncryptionError when the stored ciphertext cannot be decrypted.
 */
export function openCredential(
  id: string,
  options: { includeDisabled?: boolean } = {},
): OpenedCredential | null {
  const onlyEnabled = options.includeDisabled ? '' : ' AND enabled = 1';
  const row = queryOne<CredentialRow>(
    `SELECT * FROM provider_credentials WHERE id = ?${onlyEnabled}`,
    [id],
  );
  if (!row) return null;
  return {
    id: row.id,
    providerId: row.provider_id,
    label: row.label,
    apiKey: open(row.key_enc),
  };
}
