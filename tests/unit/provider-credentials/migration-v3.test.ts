import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADDITIVE_COLUMNS,
  SCHEMA_DDL,
  applyAdditiveColumnMigrations,
  execute,
  loadSqliteModule,
  queryAll,
  queryOne,
} from '@/lib/db';
import { createProvider } from '@/lib/providers';
import { appendCredentialEvent, listCredentialEvents } from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';

type Db = InstanceType<ReturnType<typeof loadSqliteModule>['DatabaseSync']>;

/** The three tables as the credential-pool release (d9f608e) created them. */
const POOL_RELEASE_DDL = `
CREATE TABLE providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
  base_url TEXT NOT NULL, api_key_enc TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  key_strategy TEXT NOT NULL DEFAULT 'round-robin'
    CHECK (key_strategy IN ('failover', 'round-robin', 'random')),
  key_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10),
  key_cursor INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE provider_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  label TEXT NOT NULL, key_enc TEXT NOT NULL, key_hint TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown', 'ok', 'rate_limited', 'invalid', 'exhausted', 'error')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0, cooldown_until INTEGER, last_status INTEGER,
  last_error TEXT, last_checked_at INTEGER, last_check_latency_ms INTEGER, last_used_at INTEGER,
  last_success_at INTEGER, last_failure_at INTEGER, success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, UNIQUE (provider_id, key_fingerprint)
);
CREATE TABLE request_logs (
  id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, protocol TEXT NOT NULL, path TEXT NOT NULL,
  model TEXT, upstream TEXT, status INTEGER NOT NULL, latency_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER, output_tokens INTEGER, api_key_id TEXT, error TEXT,
  stream INTEGER NOT NULL DEFAULT 0, route_id TEXT, route_model TEXT, upstream_model TEXT,
  attempts INTEGER, credential_id TEXT, credential_attempts INTEGER
);
`;

function open(): Db {
  const { DatabaseSync } = loadSqliteModule();
  return new DatabaseSync(':memory:') as unknown as Db;
}

function columns(db: Db, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .map((row) => String(row.name))
    .sort();
}

function upgrade(db: Db): string[] {
  db.exec(SCHEMA_DDL);
  return applyAdditiveColumnMigrations(db);
}

beforeEach(() => {
  prepareTestEnv();
});

describe('upgrade from the credential-pool release', () => {
  it('adds every new column and the events table, keeping rows and their defaults', () => {
    const db = open();
    db.exec(POOL_RELEASE_DDL);
    db.exec(
      `INSERT INTO providers (id, name, protocol, base_url, api_key_enc, created_at)
         VALUES ('p1', 'old', 'anthropic', 'https://old.test', '', 1);
       INSERT INTO provider_credentials
         (id, provider_id, label, key_enc, key_hint, key_fingerprint, created_at, updated_at)
         VALUES ('c1', 'p1', 'Key 1', 'enc', 'sk-a…zzzz', 'fp', 1, 1);`,
    );
    const added = upgrade(db);
    expect(added).toEqual(
      expect.arrayContaining([
        'provider_credentials.note',
        'provider_credentials.expires_at',
        'provider_credentials.rpm_limit',
        'provider_credentials.patrol_invalid_streak',
        'providers.patrol_enabled',
        'providers.patrol_interval_min',
        'providers.auto_disable_after',
        'providers.patrol_last_run_at',
        'providers.patrol_last_summary',
      ]),
    );
    const provider = db.prepare('SELECT * FROM providers WHERE id = ?').get('p1') as Record<string, unknown>;
    expect(provider).toMatchObject({
      patrol_enabled: 0,
      patrol_interval_min: 30,
      auto_disable_after: 0,
      patrol_last_run_at: null,
      patrol_last_summary: null,
    });
    const key = db.prepare('SELECT * FROM provider_credentials WHERE id = ?').get('c1') as Record<string, unknown>;
    expect(key).toMatchObject({ note: null, expires_at: null, rpm_limit: null, patrol_invalid_streak: 0 });
    // Idempotent: a second boot finds everything and applies nothing.
    expect(upgrade(db)).toEqual([]);
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>)
      .map((row) => row.name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'idx_request_logs_credential',
        'idx_provider_credentials_expires',
        'idx_credential_events_credential',
        'idx_credential_events_provider',
      ]),
    );
  });

  it('ends with the same columns as a database created today', () => {
    const upgraded = open();
    upgraded.exec(POOL_RELEASE_DDL);
    upgrade(upgraded);
    const fresh = open();
    expect(upgrade(fresh)).toEqual([]);
    for (const table of ['providers', 'provider_credentials', 'request_logs', 'credential_events']) {
      expect(columns(upgraded, table), table).toEqual(columns(fresh, table));
    }
  });

  it('keeps the column checks of the old release (rpm limit and patrol interval)', () => {
    const db = open();
    db.exec(POOL_RELEASE_DDL);
    upgrade(db);
    db.exec(`INSERT INTO providers (id, name, protocol, base_url, api_key_enc, created_at)
               VALUES ('p', 'n', 'openai', 'https://x.test', '', 1)`);
    expect(() => db.exec("UPDATE providers SET patrol_interval_min = 1 WHERE id = 'p'")).toThrow();
    expect(() => db.exec("UPDATE providers SET auto_disable_after = 21 WHERE id = 'p'")).toThrow();
    db.exec(`INSERT INTO provider_credentials
               (id, provider_id, label, key_enc, key_hint, key_fingerprint, created_at, updated_at)
               VALUES ('c', 'p', 'k', 'e', 'h', 'f', 1, 1)`);
    expect(() => db.exec("UPDATE provider_credentials SET rpm_limit = 0 WHERE id = 'c'")).toThrow();
    db.exec("UPDATE provider_credentials SET rpm_limit = 100000 WHERE id = 'c'");
  });
});

describe('fresh database', () => {
  it('declares every additive column in SCHEMA_DDL as well, so no ALTER is needed', () => {
    const db = open();
    db.exec(SCHEMA_DDL);
    for (const entry of ADDITIVE_COLUMNS) {
      expect(columns(db, entry.table), `${entry.table}.${entry.column}`).toContain(entry.column);
    }
  });

  it('accepts events, and a deleted provider takes its events with it', () => {
    const provider = createProvider({ name: 'p', protocol: 'openai', baseUrl: 'https://p.test' });
    appendCredentialEvent({
      providerId: provider.id,
      credentialId: 'ghost',
      label: 'Ghost',
      kind: 'deleted',
      actor: 'admin:u1',
    });
    expect(listCredentialEvents({ providerId: provider.id }).data).toHaveLength(1);
    execute('DELETE FROM providers WHERE id = ?', [provider.id]);
    expect(queryAll('SELECT id FROM credential_events')).toEqual([]);
    expect(queryOne("SELECT name FROM sqlite_master WHERE name = 'credential_events'")).toBeDefined();
  });
});
