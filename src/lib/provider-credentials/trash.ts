import { newId } from '@/lib/crypto';
import { execute, queryAll, type SqliteValue } from '@/lib/db';
import type { CredentialHealth } from '@/lib/types';
import type { CredentialRow } from './repository';
import { TRASH_TTL_MS } from './validation';

/**
 * The recycle bin behind "Undo" (`credential_trash`).
 *
 * A delete is a hard delete: the key leaves `provider_credentials` in the same
 * transaction that writes its snapshot here, so a plain `GET` never shows it again. The
 * snapshot is what makes the undo survive a refresh - the browser holds only the masked
 * key, so the row cannot be rebuilt client side.
 *
 * Everything here runs inside the caller's transaction (`withTransaction` in `crud.ts`);
 * this module never begins one of its own.
 *
 * Retention is honest rather than hard: a row expires after {@link TRASH_TTL_MS} and is
 * physically removed by the next delete or restore ({@link purgeExpiredTrash}). The
 * repository has one timer source (the patrol heartbeat) and this feature does not add a
 * second one.
 */

/** One snapshot: the whole row as it was, plus who deleted it and when it expires. */
export interface TrashRow {
  id: string;
  provider_id: string;
  batch_id: string;
  label: string;
  key_enc: string;
  key_hint: string;
  key_fingerprint: string;
  payload: string;
  deleted_by: string;
  deleted_at: number;
  expires_at: number;
}

/**
 * Columns of `provider_credentials` a restore writes back, in insert order.
 *
 * Written out by hand on purpose: a snapshot is a JSON object, and mapping it column by
 * column is what turns "the payload lost a field" into a reported `corrupt` row instead of
 * an INSERT that silently drops it.
 */
export const RESTORE_COLUMNS: readonly string[] = [
  'id',
  'provider_id',
  'label',
  'key_enc',
  'key_hint',
  'key_fingerprint',
  'enabled',
  'position',
  'health',
  'consecutive_failures',
  'cooldown_until',
  'last_status',
  'last_error',
  'last_checked_at',
  'last_check_latency_ms',
  'last_used_at',
  'last_success_at',
  'last_failure_at',
  'success_count',
  'failure_count',
  'created_at',
  'updated_at',
  'note',
  'expires_at',
  'rpm_limit',
  'patrol_invalid_streak',
];

/** `NOT NULL` in `provider_credentials`: a snapshot without one of them is unusable. */
const REQUIRED_COLUMNS: readonly string[] = [
  'id',
  'provider_id',
  'label',
  'enabled',
  'position',
  'health',
  'consecutive_failures',
  'success_count',
  'failure_count',
  'created_at',
  'updated_at',
  'patrol_invalid_streak',
];

const HEALTHS: readonly CredentialHealth[] = [
  'unknown',
  'ok',
  'rate_limited',
  'invalid',
  'exhausted',
  'error',
];

/** The two columns kept out of the JSON: they are real columns (see `trash.ts` doc). */
const SEALED_COLUMNS = ['key_enc', 'key_fingerprint'] as const;

/** Id of one delete, used by `POST .../credentials/restore {batchId}`. */
export function newBatchId(): string {
  return newId();
}

function serialiseSnapshot(row: CredentialRow): string {
  const snapshot: Record<string, SqliteValue> = {};
  for (const [column, value] of Object.entries(row)) {
    if ((SEALED_COLUMNS as readonly string[]).includes(column)) continue;
    snapshot[column] = value as SqliteValue;
  }
  return JSON.stringify(snapshot);
}

function clearSnapshots(ids: readonly string[]): void {
  for (const id of ids) execute('DELETE FROM credential_trash WHERE id = ?', [id]);
}

/**
 * Snapshot every deleted row, in the caller's transaction.
 *
 * Rows already in the bin under the same id are dropped first: `credential_trash.id` is
 * the primary key, and "delete → restore failed (`pool_full`) → delete again" is a path a
 * user can reach. Without this, the second `INSERT` would hit the primary key and roll the
 * whole delete transaction - the hard delete included - back.
 *
 * @returns how many snapshots were written.
 */
export function pushTrash(
  rows: readonly CredentialRow[],
  batchId: string,
  actor: string,
  now: number,
): number {
  if (rows.length === 0) return 0;
  clearSnapshots(rows.map((row) => row.id));
  const expiresAt = now + TRASH_TTL_MS;
  for (const row of rows) {
    execute(
      `INSERT INTO credential_trash
         (id, provider_id, batch_id, label, key_enc, key_hint, key_fingerprint, payload,
          deleted_by, deleted_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.provider_id,
        batchId,
        row.label,
        row.key_enc,
        row.key_hint,
        row.key_fingerprint,
        serialiseSnapshot(row),
        actor,
        now,
        expiresAt,
      ],
    );
  }
  return rows.length;
}

/**
 * Drop every snapshot whose retention ran out.
 *
 * Called at the start of a delete *and* of a restore: without the second call, a pool
 * nobody deletes from again would keep expired ciphertext forever.
 *
 * @returns how many rows were removed.
 */
export function purgeExpiredTrash(now: number): number {
  return execute('DELETE FROM credential_trash WHERE expires_at <= ?', [now]).changes;
}

/** Snapshots of one delete (`batchId`) or of explicit ids, always within one provider. */
export function listTrash(
  providerId: string,
  scope: { batchId?: string; ids?: readonly string[] },
): TrashRow[] {
  if (scope.batchId !== undefined) {
    return queryAll<TrashRow>(
      `SELECT * FROM credential_trash WHERE provider_id = ? AND batch_id = ?
        ORDER BY deleted_at ASC, id ASC`,
      [providerId, scope.batchId],
    );
  }
  const ids = scope.ids ?? [];
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(', ');
  return queryAll<TrashRow>(
    `SELECT * FROM credential_trash WHERE provider_id = ? AND id IN (${marks})`,
    [providerId, ...ids],
  );
}

/** Remove snapshots by id (after a restore, or when one turned out to be unusable). */
export function dropTrash(ids: readonly string[]): number {
  let removed = 0;
  for (const id of ids) {
    removed += execute('DELETE FROM credential_trash WHERE id = ?', [id]).changes;
  }
  return removed;
}

function readValue(value: unknown): SqliteValue {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

/**
 * Turn one snapshot into the values of {@link RESTORE_COLUMNS}, or `null` when it cannot
 * be trusted (bad JSON, a missing `NOT NULL` column, an unknown health).
 *
 * Unknown keys of the payload are ignored: a snapshot written by a newer release may
 * carry a column this one does not know, and that must not fail the restore.
 */
export function parseTrashRow(row: TrashRow): SqliteValue[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payload);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const source: Record<string, unknown> = {
    ...(parsed as Record<string, unknown>),
    id: row.id,
    provider_id: row.provider_id,
    label: row.label,
    key_enc: row.key_enc,
    key_hint: row.key_hint,
    key_fingerprint: row.key_fingerprint,
  };
  const values: SqliteValue[] = [];
  for (const column of RESTORE_COLUMNS) {
    const value = readValue(source[column]);
    if (value === null && REQUIRED_COLUMNS.includes(column)) return null;
    values.push(value);
  }
  const health = values[RESTORE_COLUMNS.indexOf('health')] as CredentialHealth;
  return HEALTHS.includes(health) ? values : null;
}
