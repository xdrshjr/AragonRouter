import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ADDITIVE_COLUMNS,
  SCHEMA_DDL,
  applyAdditiveColumnMigrations,
  closeDb,
  execute,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
  resetDbForTests,
  withTransaction,
  type SqliteDatabase,
} from '@/lib/db';
import { createRoute, deleteRoute } from '@/lib/model-routes';
import { prepareTestEnv } from '../test-helpers';
import { ROUTE_NOW, makeAnthropicProvider, target } from './route-fixtures';

/**
 * C-ROUTE-CORE schema: the four route tables and the four additive `request_logs`
 * columns.
 *
 * The hard requirement is the *legacy* path: a database that already holds forwarded
 * requests and predates the route columns must gain them on boot, keep every row, and
 * survive the next boot without "duplicate column name". SQLite has no
 * `ADD COLUMN IF NOT EXISTS`, so these tests pin the probe-then-alter migration.
 */

const ROUTE_TABLES = [
  'model_routes',
  'model_route_targets',
  'model_route_state',
  'model_route_cursor',
] as const;

const ROUTE_LOG_COLUMNS = ['route_id', 'route_model', 'upstream_model', 'attempts'] as const;

const tempDirs: string[] = [];

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  resetDbForTests();
  delete process.env.DATABASE_PATH;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tableNames(): string[] {
  return queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).map((row) => String(row.name));
}

function columnsOf(table: string): string[] {
  return queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => String(row.name));
}

function indexesOf(table: string): string[] {
  return queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?",
    [table],
  ).map((row) => String(row.name));
}

/** `request_logs` exactly as the release before routes created it. */
const LEGACY_REQUEST_LOGS_DDL = `
CREATE TABLE request_logs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  path TEXT NOT NULL,
  model TEXT,
  upstream TEXT,
  status INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  api_key_id TEXT,
  error TEXT,
  stream INTEGER NOT NULL DEFAULT 0
);
`.trim();

function openScratchDb(): SqliteDatabase {
  const { DatabaseSync } = loadSqliteModule();
  return new DatabaseSync(':memory:');
}

/**
 * `SCHEMA_DDL` as the previous release wrote it: the four `request_logs` columns that
 * belong to routes are removed, everything else (including `captcha_challenges.attempts`,
 * which is a different column with a similar name) is kept verbatim.
 */
function legacySchemaDdl(): string {
  const removed = new Set([
    'route_id TEXT,',
    'route_model TEXT,',
    'upstream_model TEXT,',
    'attempts INTEGER,',
  ]);
  return SCHEMA_DDL.split('\n')
    .filter((line) => !removed.has(line.trim()))
    .join('\n');
}

describe('route schema: fresh database (C-ROUTE-CORE)', () => {
  it('creates the four route tables next to the gateway tables', () => {
    getDb();
    expect(tableNames()).toEqual(
      expect.arrayContaining([
        ...ROUTE_TABLES,
        'api_keys',
        'providers',
        'request_logs',
        'models',
        'model_tier_grants',
        'users',
      ]),
    );
  });

  it('declares every documented column', () => {
    getDb();
    expect(columnsOf('model_routes')).toEqual(
      expect.arrayContaining([
        'id',
        'public_model_id',
        'public_model_id_lower',
        'display_name',
        'description',
        'system_prompt',
        'strategy',
        'enabled',
        'max_attempts',
        'created_at',
        'updated_at',
      ]),
    );
    expect(columnsOf('model_route_targets')).toEqual(
      expect.arrayContaining([
        'id',
        'route_id',
        'provider_id',
        'upstream_model_id',
        'weight',
        'enabled',
        'position',
      ]),
    );
    expect(columnsOf('model_route_state')).toEqual(
      expect.arrayContaining([
        'route_id',
        'target_id',
        'consecutive_failures',
        'cooldown_until',
        'last_failure_at',
        'last_success_at',
        'updated_at',
      ]),
    );
    expect(columnsOf('model_route_cursor')).toEqual(
      expect.arrayContaining(['route_id', 'protocol', 'cursor', 'state', 'updated_at']),
    );
    expect(columnsOf('request_logs')).toEqual(expect.arrayContaining([...ROUTE_LOG_COLUMNS]));
  });

  it('indexes the route lookups and the new log column', () => {
    getDb();
    expect(indexesOf('model_routes')).toEqual(
      expect.arrayContaining(['idx_model_routes_created_at', 'idx_model_routes_enabled']),
    );
    expect(indexesOf('model_route_targets')).toEqual(
      expect.arrayContaining([
        'idx_model_route_targets_route',
        'idx_model_route_targets_provider',
      ]),
    );
    expect(indexesOf('request_logs')).toContain('idx_request_logs_route_id');
  });

  it('never creates a second route row for the same public model, whatever the case', () => {
    getDb();
    const insert = (id: string, lower: string) =>
      execute(
        'INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name, ' +
          'strategy, enabled, max_attempts, created_at, updated_at) ' +
          "VALUES (?, ?, ?, 'Pool', 'failover', 1, 2, ?, ?)",
        [id, lower, lower, ROUTE_NOW, ROUTE_NOW],
      );
    expect(() => insert('a', 'pool-a')).not.toThrow();
    expect(() => insert('b', 'pool-a')).toThrow(/UNIQUE constraint failed/);
  });

  it('enforces the documented CHECK constraints at the SQL level', () => {
    getDb();
    const insertRoute = (id: string, strategy: string, maxAttempts: number) =>
      execute(
        `INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name,
           strategy, enabled, max_attempts, created_at, updated_at)
         VALUES (?, ?, ?, 'Pool', ?, 1, ?, ?, ?)`,
        [id, id, id, strategy, maxAttempts, ROUTE_NOW, ROUTE_NOW],
      );
    expect(() => insertRoute('typed-ok', 'round-robin', 5)).not.toThrow();
    expect(() => insertRoute('typed-bad-strategy', 'least-busy', 2)).toThrow(
      /CHECK constraint failed/,
    );
    expect(() => insertRoute('typed-bad-attempts', 'failover', 6)).toThrow(
      /CHECK constraint failed/,
    );

    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'weighted-pool',
        targets: [target(provider, 'claude-3')],
      },
      ROUTE_NOW,
    );
    const insertTarget = (id: string, weight: number) =>
      execute(
        'INSERT INTO model_route_targets ' +
          '(id, route_id, provider_id, upstream_model_id, weight, enabled, position) ' +
          'VALUES (?, ?, ?, ?, ?, 1, 9)',
        [id, route.id, provider.id, 'claude-3-haiku', weight],
      );
    expect(() => insertTarget('w-1', 1)).not.toThrow();
    expect(() => insertTarget('w-0', 0)).toThrow(/CHECK constraint failed/);
    expect(() => insertTarget('w-101', 101)).toThrow(/CHECK constraint failed/);
  });

  it('drops the targets of a deleted provider instead of leaving them dangling', () => {
    getDb();
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'cascade-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    expect(route.targets).toHaveLength(1);

    execute('DELETE FROM providers WHERE id = ?', [provider.id]);

    const surviving = queryAll<{ id: string }>(
      'SELECT id FROM model_route_targets WHERE route_id = ?',
      [route.id],
    );
    expect(surviving).toHaveLength(0);
    // The route itself stays: an operator sees an empty pool to repair, not a lost route.
    expect(
      queryOne<{ id: string }>('SELECT id FROM model_routes WHERE id = ?', [route.id])?.id,
    ).toBe(route.id);
  });

  it('removes the pool, health rows and cursor of a deleted route', () => {
    getDb();
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'delete-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    execute(
      'INSERT INTO model_route_state (route_id, target_id, consecutive_failures, updated_at) ' +
        'VALUES (?, ?, 2, ?)',
      [route.id, route.targets[0]?.id ?? '', ROUTE_NOW],
    );
    execute('INSERT INTO model_route_cursor (route_id, protocol, cursor, updated_at) ' +
      'VALUES (?, ?, 4, ?)', [route.id, 'anthropic', ROUTE_NOW]);

    expect(deleteRoute(route.id)).toBe(true);
    expect(queryAll('SELECT * FROM model_route_targets WHERE route_id = ?', [route.id])).toEqual(
      [],
    );
    expect(queryAll('SELECT * FROM model_route_state WHERE route_id = ?', [route.id])).toEqual([]);
    expect(queryAll('SELECT * FROM model_route_cursor WHERE route_id = ?', [route.id])).toEqual([]);
  });
});

describe('route schema: transactions', () => {
  it('commits a multi-statement write and rolls back a failing one', () => {
    getDb();
    expect(
      withTransaction(() => {
        execute(
          "INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name, " +
            "strategy, enabled, max_attempts, created_at, updated_at) " +
            "VALUES ('tx-ok', 'tx-pool', 'tx-pool', 'Tx', 'failover', 1, 2, ?, ?)",
          [ROUTE_NOW, ROUTE_NOW],
        );
        return 'done';
      }),
    ).toBe('done');
    expect(queryOne('SELECT id FROM model_routes WHERE id = ?', ['tx-ok'])?.id).toBe('tx-ok');

    expect(() =>
      withTransaction(() => {
        execute(
          "INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name, " +
            "strategy, enabled, max_attempts, created_at, updated_at) " +
            "VALUES ('tx-rollback', 'tx-other', 'tx-other', 'Tx', 'failover', 1, 2, ?, ?)",
          [ROUTE_NOW, ROUTE_NOW],
        );
        throw new Error('boom');
      }),
    ).toThrow('boom');
    // Nothing of the aborted unit of work survives.
    expect(queryOne('SELECT id FROM model_routes WHERE id = ?', ['tx-rollback'])).toBeUndefined();
    // …and the connection is still usable afterwards.
    expect(() =>
      withTransaction(() => execute('SELECT 1', [])),
    ).not.toThrow();
  });

  it('reuses an outer transaction instead of nesting a second BEGIN', () => {
    getDb();
    expect(() =>
      withTransaction(() =>
        withTransaction(() =>
          execute(
            "INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name, " +
              "strategy, enabled, max_attempts, created_at, updated_at) " +
              "VALUES ('tx-nested', 'tx-nested', 'tx-nested', 'Tx', 'failover', 1, 2, ?, ?)",
            [ROUTE_NOW, ROUTE_NOW],
          ),
        ),
      ),
    ).not.toThrow();
    expect(queryOne('SELECT id FROM model_routes WHERE id = ?', ['tx-nested'])?.id).toBe(
      'tx-nested',
    );
  });
});

describe('route schema: legacy database upgrade', () => {
  it('adds the four request_logs columns and keeps every existing row', () => {
    const db = openScratchDb();
    try {
      db.exec(LEGACY_REQUEST_LOGS_DDL);
      db.exec(
        "INSERT INTO request_logs (id, created_at, protocol, path, status) " +
          "VALUES ('log-old', 7, 'anthropic', '/api/v1/messages', 200)",
      );

      const applied = applyAdditiveColumnMigrations(db);
      expect(applied).toEqual(
        expect.arrayContaining(ROUTE_LOG_COLUMNS.map((column) => `request_logs.${column}`)),
      );

      const columns = db
        .prepare('PRAGMA table_info(request_logs)')
        .all()
        .map((row) => String(row.name));
      expect(columns).toEqual(expect.arrayContaining([...ROUTE_LOG_COLUMNS]));

      const row = db.prepare('SELECT * FROM request_logs WHERE id = ?').get('log-old');
      expect(row?.status).toBe(200);
      expect(row?.path).toBe('/api/v1/messages');
      // A row that predates routes has no route: NULL, not a fabricated value.
      expect(row?.route_id).toBeNull();
      expect(row?.attempts).toBeNull();
    } finally {
      db.close();
    }
  });

  it('is a no-op on the second run and never raises a duplicate column error', () => {
    const db = openScratchDb();
    try {
      db.exec(LEGACY_REQUEST_LOGS_DDL);
      const first = applyAdditiveColumnMigrations(db);
      expect(first.length).toBeGreaterThanOrEqual(ROUTE_LOG_COLUMNS.length);
      expect(applyAdditiveColumnMigrations(db)).toEqual([]);
      expect(applyAdditiveColumnMigrations(db)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('skips a table that does not exist yet instead of aborting the migration', () => {
    const db = openScratchDb();
    try {
      // A partial database: only `users` was created.
      db.exec(
        `CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL,
           username_lower TEXT NOT NULL UNIQUE, display_name TEXT, password_hash TEXT NOT NULL,
           role TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL, last_login_at INTEGER)`,
      );
      expect(applyAdditiveColumnMigrations(db)).toEqual(['users.tier']);
    } finally {
      db.close();
    }
  });

  it('declares each additive column exactly once, and each definition names its column', () => {
    const declared = ADDITIVE_COLUMNS.map((entry) => `${entry.table}.${entry.column}`);
    expect(new Set(declared).size).toBe(declared.length);
    for (const entry of ADDITIVE_COLUMNS) {
      expect(entry.definition).toContain(entry.column);
    }
    expect(declared).toEqual(
      expect.arrayContaining(ROUTE_LOG_COLUMNS.map((column) => `request_logs.${column}`)),
    );
  });

  it('opens a populated pre-route database file without error and keeps its rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-route-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'legacy', 'aragon.db');
    fs.mkdirSync(path.dirname(file), { recursive: true });

    const { DatabaseSync } = loadSqliteModule();
    const legacy = new DatabaseSync(file);
    legacy.exec(legacySchemaDdl());
    legacy.exec(
      "INSERT INTO request_logs (id, created_at, protocol, path, status) " +
        "VALUES ('log-legacy', 11, 'openai', '/api/v1/chat/completions', 502)",
    );
    legacy.close();

    process.env.DATABASE_PATH = file;
    closeDb();
    expect(() => getDb()).not.toThrow();
    const kept = queryOne<{ status: number; route_id: string | null }>(
      'SELECT status, route_id FROM request_logs WHERE id = ?',
      ['log-legacy'],
    );
    expect(kept?.status).toBe(502);
    expect(kept?.route_id).toBeNull();
    expect(tableNames()).toEqual(expect.arrayContaining([...ROUTE_TABLES]));

    // Second boot: still quiet, still complete.
    closeDb();
    expect(() => getDb()).not.toThrow();
    expect(columnsOf('request_logs')).toEqual(expect.arrayContaining([...ROUTE_LOG_COLUMNS]));
  });
});
