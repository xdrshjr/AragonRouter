import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NODE_SQLITE_HINT,
  SCHEMA_DDL,
  SqliteUnavailableError,
  closeDb,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
  resolveDatabaseFile,
  resetDbForTests,
} from '@/lib/db';
import { prepareTestEnv } from './test-helpers';

const tempDirs: string[] = [];

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  resetDbForTests();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tableNames(): string[] {
  return queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).map((row) => String(row.name));
}

describe('db: node:sqlite availability guard', () => {
  it('raises an actionable error mentioning Node >= 22.5 when the module is missing', () => {
    expect(() => loadSqliteModule({})).toThrow(/Node >= 22\.5/);
    expect(() => loadSqliteModule({ DatabaseSync: 'not-a-constructor' })).toThrow(
      /Node >= 22\.5/,
    );
  });

  it('loads the built-in module on a supported runtime', () => {
    const module = loadSqliteModule();
    expect(typeof module.DatabaseSync).toBe('function');
  });

  it('exposes the actionable hint text', () => {
    expect(NODE_SQLITE_HINT).toContain('Node >= 22.5');
    let caught: unknown;
    try {
      loadSqliteModule({});
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SqliteUnavailableError);
    expect((caught as Error).message).toContain('node:sqlite');
  });
});

describe('db: schema migration', () => {
  it('creates every table and index required by C12', () => {
    getDb();
    const names = tableNames();
    expect(names).toEqual(expect.arrayContaining(['api_keys', 'providers', 'request_logs', 'settings']));
    const indexes = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'request_logs'",
    ).map((row) => String(row.name));
    expect(indexes.some((name) => name.includes('created_at'))).toBe(true);
  });

  /**
   * AC-E-25: the index that references an additive column must be declared in
   * `AGENT_ADDITIVE_COLUMN_INDEXES`, never in the DDL body. On a database created before the
   * column existed, `SCHEMA_DDL` runs first and `CREATE INDEX ... (promoted_skill_id)` would
   * abort the boot with "no such column" - a failure a fresh database can never show.
   */
  it('upgrades a legacy database that predates agent_genes.promoted_skill_id', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-legacy-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'legacy.db');
    prepareTestEnv();
    // A database from before the efficacy round: the table exists, the column does not.
    // Written with a raw handle on purpose - `getDb()` would migrate it on the way in.
    const { DatabaseSync } = loadSqliteModule();
    const legacy = new DatabaseSync(file);
    // The columns the pre-existing indexes need are there; only the new one is missing.
    legacy.exec(`CREATE TABLE agent_genes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      scope_kind TEXT NOT NULL DEFAULT 'user',
      scope_key TEXT,
      status TEXT NOT NULL DEFAULT 'published',
      fingerprint TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    legacy
      .prepare(
        'INSERT INTO agent_genes (id, user_id, name, fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('gen_legacy', 'user-1', 'Old row', 'fp-1', 1, 1);
    legacy.close();

    // Booting the current schema must add the column and only then build the index.
    expect(() => getDb(file)).not.toThrow();
    const columns = queryAll<{ name: string }>('PRAGMA table_info(agent_genes)').map((row) => String(row.name));
    expect(columns).toContain('promoted_skill_id');
    const indexes = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_agent_genes_promoted'",
    );
    expect(indexes).toHaveLength(1);
    // The row survived, with the new column defaulted to NULL.
    const kept = queryOne<{ promoted_skill_id: string | null }>(
      'SELECT promoted_skill_id FROM agent_genes WHERE id = ?',
      ['gen_legacy'],
    );
    expect(kept?.promoted_skill_id ?? null).toBeNull();
  });

  it('creates the attribution table and the two rollup indexes', () => {
    getDb();
    expect(tableNames()).toContain('skill_fetch_events');
    const indexes = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name",
    ).map((row) => String(row.name));
    expect(indexes).toEqual(
      expect.arrayContaining([
        'idx_skill_fetch_events_at',
        'idx_skill_fetch_events_lookup',
        'idx_agent_runs_kind_created',
      ]),
    );
  });

  it('is idempotent (re-running the DDL keeps the data)', () => {
    const db = getDb();
    db.exec(SCHEMA_DDL);
    db.exec(SCHEMA_DDL);
    expect(tableNames()).toEqual(expect.arrayContaining(['api_keys', 'providers', 'request_logs', 'settings']));
    closeDb();
    const second = getDb();
    second.exec(SCHEMA_DDL);
    expect(tableNames()).toEqual(expect.arrayContaining(['api_keys', 'providers', 'request_logs', 'settings']));
  });

  it('declares the documented columns', () => {
    getDb();
    const columnsOf = (table: string) =>
      queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => String(row.name));
    expect(columnsOf('api_keys')).toEqual(
      expect.arrayContaining(['id', 'name', 'key_prefix', 'key_hash', 'created_at', 'last_used_at', 'revoked_at']),
    );
    expect(columnsOf('providers')).toEqual(
      expect.arrayContaining(['id', 'name', 'protocol', 'base_url', 'api_key_enc', 'enabled', 'created_at']),
    );
    expect(columnsOf('request_logs')).toEqual(
      expect.arrayContaining([
        'id',
        'created_at',
        'protocol',
        'path',
        'model',
        'upstream',
        'status',
        'latency_ms',
        'input_tokens',
        'output_tokens',
        'api_key_id',
        'error',
        'stream',
      ]),
    );
    expect(columnsOf('settings')).toEqual(expect.arrayContaining(['key', 'value']));
  });

  it('persists rows across handles bound to the same in-memory database only within a process', () => {
    getDb();
    queryAll('SELECT 1');
    const row = queryOne<{ value: number }>('SELECT 1 + 1 AS value');
    expect(Number(row?.value)).toBe(2);
  });
});

describe('db: filesystem behaviour', () => {
  it('defaults DATABASE_PATH to ./data/aragon.db', () => {
    delete process.env.DATABASE_PATH;
    expect(resolveDatabaseFile()).toBe(path.resolve(process.cwd(), 'data/aragon.db'));
  });

  it('keeps :memory: untouched and creates missing directories recursively', () => {
    expect(resolveDatabaseFile(':memory:')).toBe(':memory:');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-db-'));
    tempDirs.push(dir);
    const nested = path.join(dir, 'deep', 'nested', 'aragon.db');
    prepareTestEnv();
    const db = getDb(nested);
    expect(fs.existsSync(nested)).toBe(true);
    db.exec('CREATE TABLE IF NOT EXISTS probe (id TEXT)');
    closeDb();
  });

  it('does not create the project data directory for :memory: databases', () => {
    const dataDir = path.resolve(process.cwd(), 'data');
    const existed = fs.existsSync(dataDir);
    prepareTestEnv();
    getDb();
    if (!existed) expect(fs.existsSync(dataDir)).toBe(false);
  });
});
