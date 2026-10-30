import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_DDL,
  applyAdditiveColumnMigrations,
  columnExists,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
  type SqliteDatabase,
} from '@/lib/db';
import { seal } from '@/lib/crypto';
import {
  LEGACY_MIGRATION_MARKER,
  migrateLegacyProviderKeys,
  maskKey,
} from '@/lib/provider-credentials';
import { TEST_ENCRYPTION_KEY, prepareTestEnv } from '../test-helpers';

const LEGACY_KEY = 'sk-legacy-single-key-value';

/** A database as the release before credential pools left it: one key per provider. */
function legacyDatabase(): SqliteDatabase {
  const { DatabaseSync } = loadSqliteModule();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`CREATE TABLE providers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
    base_url TEXT NOT NULL, api_key_enc TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)`);
  db.exec(SCHEMA_DDL);
  return db;
}

function addLegacyProvider(db: SqliteDatabase, id: string, ciphertext: string): void {
  db.prepare(
    'INSERT INTO providers (id, name, protocol, base_url, api_key_enc, enabled, created_at) ' +
      "VALUES (?, ?, 'anthropic', 'https://x.test', ?, 1, 1700000000000)",
  ).run(id, `p-${id}`, ciphertext);
}

function credentialsOf(db: SqliteDatabase): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM provider_credentials ORDER BY provider_id').all();
}

function upgrade(db: SqliteDatabase): void {
  applyAdditiveColumnMigrations(db);
  migrateLegacyProviderKeys(db);
}

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('schema', () => {
  it('creates the pool table, its indexes and every additive column', () => {
    getDb();
    const tables = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).map((row) => row.name);
    expect(tables).toContain('provider_credentials');
    expect(columnExists('providers', 'key_strategy')).toBe(true);
    expect(columnExists('providers', 'key_max_attempts')).toBe(true);
    expect(columnExists('providers', 'key_cursor')).toBe(true);
    expect(columnExists('request_logs', 'credential_id')).toBe(true);
    expect(columnExists('request_logs', 'credential_attempts')).toBe(true);
    const indexes = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'provider_credentials'",
    ).map((row) => row.name);
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_provider_credentials_pool', 'idx_provider_credentials_cooldown']),
    );
  });

  it('adds the new columns to a database that predates them, and does so idempotently', () => {
    const db = legacyDatabase();
    expect(applyAdditiveColumnMigrations(db)).toEqual(
      expect.arrayContaining(['providers.key_strategy', 'providers.key_max_attempts', 'providers.key_cursor']),
    );
    expect(applyAdditiveColumnMigrations(db)).toEqual([]);
  });
});

describe('migrateLegacyProviderKeys', () => {
  it('turns each single key into the first credential, ciphertext untouched', () => {
    const db = legacyDatabase();
    const ciphertext = seal(LEGACY_KEY);
    addLegacyProvider(db, 'a', ciphertext);
    upgrade(db);

    const [credential] = credentialsOf(db);
    expect(credentialsOf(db)).toHaveLength(1);
    expect(credential).toMatchObject({
      provider_id: 'a',
      label: 'Primary key',
      key_enc: ciphertext,
      key_hint: maskKey(LEGACY_KEY),
      enabled: 1,
      position: 0,
      health: 'unknown',
    });
    const kept = db.prepare('SELECT api_key_enc FROM providers WHERE id = ?').get('a');
    expect(kept?.api_key_enc).toBe(ciphertext);
  });

  it('runs once: a second boot adds nothing and deleted keys do not come back', () => {
    const db = legacyDatabase();
    addLegacyProvider(db, 'a', seal(LEGACY_KEY));
    upgrade(db);
    upgrade(db);
    expect(credentialsOf(db)).toHaveLength(1);

    db.exec('DELETE FROM provider_credentials');
    upgrade(db);
    expect(credentialsOf(db)).toHaveLength(0);
    const marker = db.prepare('SELECT value FROM settings WHERE key = ?').get(LEGACY_MIGRATION_MARKER);
    expect(marker?.value).toBe('1');
  });

  it('keeps an undecryptable key visible as an errored credential instead of failing', () => {
    const db = legacyDatabase();
    addLegacyProvider(db, 'a', seal(LEGACY_KEY, 'f'.repeat(64)));
    upgrade(db);

    const [credential] = credentialsOf(db);
    expect(credential).toMatchObject({
      key_hint: '••••',
      key_fingerprint: 'unreadable:a',
      health: 'error',
      last_error: 'stored key cannot be decrypted; re-save it',
    });
  });

  it('backs out without a marker when ENCRYPTION_KEY is missing, then migrates once it is set', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const db = legacyDatabase();
    addLegacyProvider(db, 'a', seal(LEGACY_KEY));

    delete process.env.ENCRYPTION_KEY;
    expect(() => upgrade(db)).not.toThrow();
    expect(credentialsOf(db)).toHaveLength(0);
    expect(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(LEGACY_MIGRATION_MARKER)).toBe(
      undefined,
    );
    expect(warn).toHaveBeenCalled();

    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    upgrade(db);
    expect(credentialsOf(db)).toHaveLength(1);
  });

  it('only writes the marker on a fresh database with nothing to move', () => {
    const db = legacyDatabase();
    upgrade(db);
    expect(credentialsOf(db)).toHaveLength(0);
    expect(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(LEGACY_MIGRATION_MARKER)).toEqual(
      expect.anything(),
    );
  });

  it('is part of opening the database, so a new provider never sees a stale marker', () => {
    getDb();
    const marker = queryOne<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
      LEGACY_MIGRATION_MARKER,
    ]);
    expect(marker?.value).toBe('1');
  });
});
