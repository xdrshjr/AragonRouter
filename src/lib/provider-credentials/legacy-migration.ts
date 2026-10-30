import { EncryptionError, newId, open } from '@/lib/crypto';
import { ConfigurationError } from '@/lib/env';
import { fingerprintKey, maskKey } from './validation';

/**
 * The slice of a `node:sqlite` handle this module uses. Declared here instead of
 * imported from `db.ts` so the two files do not form an import cycle (`db.ts` calls us
 * while it opens the connection).
 */
export interface MigrationDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(...params: Array<string | number>): Record<string, unknown>[];
    get(...params: Array<string | number>): Record<string, unknown> | undefined;
    run(...params: Array<string | number | null>): unknown;
  };
}

/** `settings` key that records the one-off copy; see {@link migrateLegacyProviderKeys}. */
export const LEGACY_MIGRATION_MARKER = 'provider_credentials_migrated_v1';

const UNREADABLE_NOTE = 'stored key cannot be decrypted; re-save it';

interface LegacyProviderRow {
  id: string;
  api_key_enc: string;
  created_at: number;
}

function markerPresent(db: MigrationDatabase): boolean {
  const row = db.prepare('SELECT 1 AS present FROM settings WHERE key = ?').get(LEGACY_MIGRATION_MARKER);
  return row !== undefined;
}

function writeMarker(db: MigrationDatabase): void {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
    LEGACY_MIGRATION_MARKER,
    '1',
  );
}

function legacyProviders(db: MigrationDatabase): LegacyProviderRow[] {
  return db
    .prepare("SELECT id, api_key_enc, created_at FROM providers WHERE api_key_enc <> ''")
    .all() as unknown as LegacyProviderRow[];
}

/** Copy one provider's single key into the pool, ciphertext untouched. */
function copyLegacyKey(db: MigrationDatabase, provider: LegacyProviderRow): void {
  let hint = '••••';
  let fingerprint = `unreadable:${provider.id}`;
  let health = 'error';
  let lastError: string | null = UNREADABLE_NOTE;
  try {
    const key = open(provider.api_key_enc);
    hint = maskKey(key);
    fingerprint = fingerprintKey(key);
    health = 'unknown';
    lastError = null;
  } catch (error) {
    // ENCRYPTION_KEY missing is not "this row is bad": the caller aborts and retries later.
    if (!(error instanceof EncryptionError)) throw error;
  }
  const createdAt = Number(provider.created_at);
  db.prepare(
    `INSERT OR IGNORE INTO provider_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position,
        health, last_error, created_at, updated_at)
     VALUES (?, ?, 'Primary key', ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
  ).run(
    newId(),
    provider.id,
    provider.api_key_enc,
    hint,
    fingerprint,
    health,
    lastError,
    createdAt,
    createdAt,
  );
}

/**
 * Turn every provider's single legacy key into the first credential of its pool.
 *
 * Runs once per database, guarded by a `settings` marker instead of "no credential rows
 * yet": otherwise an operator who deleted a provider's keys would see the old column
 * resurrect them on the next restart. The original `providers.api_key_enc` is left
 * alone so a rollback to the previous release still works.
 *
 * Uses only the raw handle it is given: it runs inside `getDb()` before the connection
 * is cached, so calling `queryAll`/`withTransaction` here would recurse.
 *
 * Without a usable `ENCRYPTION_KEY` nothing can be classified, so the migration backs
 * out *without* writing the marker (and without throwing, which would take the whole app
 * down) and tries again on the next start.
 */
export function migrateLegacyProviderKeys(db: MigrationDatabase): void {
  if (markerPresent(db)) return;
  if (legacyProviders(db).length === 0) {
    writeMarker(db);
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    // Another process may have finished while this one waited for the write lock.
    if (markerPresent(db)) {
      db.exec('ROLLBACK');
      return;
    }
    for (const provider of legacyProviders(db)) copyLegacyKey(db, provider);
    writeMarker(db);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // the original error matters more than a failed rollback
    }
    if (error instanceof ConfigurationError) {
      console.warn(
        `[db] provider keys were not migrated into credential pools yet: ${error.message}`,
      );
      return;
    }
    throw error;
  }
}
