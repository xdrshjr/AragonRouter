import { open } from '@/lib/crypto';
import { queryAll, queryOne } from '@/lib/db';
import type {
  CredentialAvailability,
  CredentialHealth,
  CredentialPublic,
  CredentialSummary,
} from '@/lib/types';
import {
  CredentialNotFoundError,
  CredentialValidationError,
  LIST_LIMIT_DEFAULT,
  LIST_LIMIT_MAX,
} from './validation';

/** Health values that make an enabled credential need the operator's attention. */
export const ATTENTION_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted'];
/** Health values the `problem` filter lists. */
export const PROBLEM_HEALTH: readonly CredentialHealth[] = [
  'invalid',
  'exhausted',
  'rate_limited',
  'error',
];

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
}

function isoOrNull(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : new Date(Number(value)).toISOString();
}

function numberOrNull(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function deriveAvailability(
  enabled: boolean,
  cooldownUntil: number | null,
  now: number,
): CredentialAvailability {
  if (!enabled) return 'disabled';
  return cooldownUntil !== null && cooldownUntil > now ? 'cooling' : 'available';
}

export function toCredentialPublic(row: CredentialRow, now: number = Date.now()): CredentialPublic {
  const enabled = Number(row.enabled) === 1;
  const cooldownUntil = numberOrNull(row.cooldown_until);
  return {
    id: row.id,
    providerId: row.provider_id,
    label: row.label,
    maskedKey: row.key_hint,
    enabled,
    health: row.health,
    availability: deriveAvailability(enabled, cooldownUntil, now),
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
}

const SUMMARY_SQL = `
  SELECT provider_id,
         COUNT(*) AS total,
         COALESCE(SUM(enabled), 0) AS enabled,
         COALESCE(SUM(CASE WHEN enabled = 1 AND cooldown_until > ? THEN 1 ELSE 0 END), 0) AS cooling,
         COALESCE(SUM(CASE WHEN enabled = 1 AND health IN ('invalid', 'exhausted')
                           THEN 1 ELSE 0 END), 0) AS attention
    FROM provider_credentials`;

export function emptySummary(): CredentialSummary {
  return { total: 0, enabled: 0, available: 0, cooling: 0, attention: 0, disabled: 0 };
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

/** Pool counters of one provider. */
export function summarizeCredentials(
  providerId: string,
  now: number = Date.now(),
): CredentialSummary {
  const row = queryOne<SummaryRow>(`${SUMMARY_SQL} WHERE provider_id = ? GROUP BY provider_id`, [
    now,
    providerId,
  ]);
  return row ? summaryFromRow(row) : emptySummary();
}

/** Pool counters of every provider in one aggregate query (no per-provider N+1). */
export function summarizeAllCredentials(now: number = Date.now()): Map<string, CredentialSummary> {
  const rows = queryAll<SummaryRow>(`${SUMMARY_SQL} GROUP BY provider_id`, [now]);
  return new Map(rows.map((row) => [row.provider_id, summaryFromRow(row)]));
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
  | 'cooling'
  | 'attention';

export const CREDENTIAL_STATUS_FILTERS: readonly CredentialStatusFilter[] = [
  'all',
  'enabled',
  'disabled',
  'healthy',
  'problem',
  'cooling',
  'attention',
];

export interface ListCredentialsOptions {
  search?: string | null;
  status?: string | null;
  limit?: number | string | null;
  cursor?: string | null;
  now?: number;
}

export interface ListCredentialsResult {
  data: CredentialPublic[];
  nextCursor: string | null;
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

function parseStatus(value: string | null | undefined): CredentialStatusFilter {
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

/** SQL fragment for one status filter; `usesNow` says it binds one `now` parameter. */
function statusCondition(status: CredentialStatusFilter): { sql: string; usesNow: boolean } | null {
  switch (status) {
    case 'enabled':
      return { sql: 'enabled = 1', usesNow: false };
    case 'disabled':
      return { sql: 'enabled = 0', usesNow: false };
    case 'problem':
      return { sql: healthList(PROBLEM_HEALTH), usesNow: false };
    case 'attention':
      return { sql: `enabled = 1 AND ${healthList(ATTENTION_HEALTH)}`, usesNow: false };
    case 'cooling':
      return { sql: 'enabled = 1 AND cooldown_until > ?', usesNow: true };
    case 'healthy':
      return {
        sql:
          'enabled = 1 AND (cooldown_until IS NULL OR cooldown_until <= ?) ' +
          `AND NOT ${healthList(ATTENTION_HEALTH)}`,
        usesNow: true,
      };
    default:
      return null;
  }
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

/**
 * Keyset-paginated listing in priority order. Never decrypts: the mask is stored.
 *
 * @throws CredentialValidationError for a bad `limit`, `status` or `cursor`.
 */
export function listCredentials(
  providerId: string,
  options: ListCredentialsOptions = {},
): ListCredentialsResult {
  const limit = parseLimit(options.limit);
  const status = parseStatus(options.status);
  const now = options.now ?? Date.now();
  const conditions = ['provider_id = ?'];
  const params: (string | number)[] = [providerId];

  const filter = statusCondition(status);
  if (filter) {
    conditions.push(filter.sql);
    if (filter.usesNow) params.push(now);
  }
  const search = typeof options.search === 'string' ? options.search.trim() : '';
  if (search.length > 0) {
    conditions.push("(label LIKE ? ESCAPE '\\' OR key_hint LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(search.slice(0, 100))}%`;
    params.push(pattern, pattern);
  }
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
