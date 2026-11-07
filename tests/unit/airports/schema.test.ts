import { beforeEach, describe, expect, it } from 'vitest';
import {
  SCHEMA_DDL,
  applyAdditiveColumnMigrations,
  columnExists,
  execute,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
  type SqliteDatabase,
} from '@/lib/db';
import { createProvider } from '@/lib/providers';
import { AirportValidationError, createAirport, deleteAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import { prepareTestEnv } from '../test-helpers';

/**
 * The C-EGRESS schema: six new tables, four nullable `request_logs` columns, and the
 * upgrade path of a database that predates all of it.
 *
 * Two rules decide most of these cases: `airports.name` is unique case-insensitively
 * through one `COLLATE NOCASE` index (P0-1), and `deleteAirport()` must empty the child
 * tables *explicitly* - a build where `PRAGMA foreign_keys` silently stayed off must not
 * leave dangling rows behind (P0-1's sibling rule).
 */

const TABLES = [
  'airports',
  'airport_nodes',
  'airport_sync_runs',
  'airport_cursor',
  'provider_egress',
  'provider_egress_airports',
];

const EGRESS_LOG_COLUMNS = [
  'egress_airport_id',
  'egress_node_id',
  'egress_node_name',
  'egress_attempts',
];

function tableNames(): string[] {
  return queryAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map(
    (row) => row.name,
  );
}

function indexNames(table: string): string[] {
  return queryAll<{ name: string }>(
    'SELECT name FROM sqlite_master WHERE type = %s AND tbl_name = ?'.replace('%s', "'index'"),
    [table],
  ).map((row) => row.name);
}

function count(sql: string, params: unknown[] = []): number {
  const row = queryOne<{ total: number }>(sql, params as never[]);
  return Number(row?.total ?? -1);
}

/** A database as the release before C-EGRESS left it: no egress columns on `request_logs`. */
function legacyDatabase(): SqliteDatabase {
  const { DatabaseSync } = loadSqliteModule();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`CREATE TABLE request_logs (
    id TEXT PRIMARY KEY,
    status INTEGER NOT NULL,
    model TEXT,
    api_key_id TEXT,
    created_at INTEGER NOT NULL)`);
  db.exec("INSERT INTO request_logs (id, status, model, created_at) VALUES ('log-1', 200, 'm', 1700000000000)");
  db.exec(SCHEMA_DDL);
  return db;
}

describe('C-EGRESS schema on a fresh database', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('creates the six tables, their indexes and the four log columns', () => {
    getDb();
    const tables = tableNames();
    for (const table of TABLES) expect(tables, table).toContain(table);

    for (const column of EGRESS_LOG_COLUMNS) {
      expect(columnExists('request_logs', column), column).toBe(true);
    }
    expect(indexNames('airports')).toEqual(
      expect.arrayContaining(['idx_airports_name', 'idx_airports_sync_due']),
    );
    expect(indexNames('airport_nodes')).toEqual(
      expect.arrayContaining([
        'idx_airport_nodes_pool',
        'idx_airport_nodes_health',
        'idx_airport_nodes_patrol',
        'idx_airport_nodes_core_name',
      ]),
    );
    expect(indexNames('request_logs')).toContain('idx_request_logs_egress_airport');
  });

  it('boots twice without a duplicate-column error', () => {
    expect(applyAdditiveColumnMigrations(getDb())).toEqual([]);
    expect(applyAdditiveColumnMigrations(getDb())).toEqual([]);
    expect(tableNames()).toEqual(expect.arrayContaining(TABLES));
  });
});

describe('C-EGRESS upgrade of a legacy database', () => {
  it('adds the four log columns, keeps every row, and builds the index after the ALTER', () => {
    const db = legacyDatabase();
    expect(columnExists('request_logs', 'egress_airport_id', db)).toBe(false);

    const applied = applyAdditiveColumnMigrations(db);
    expect(applied).toEqual(expect.arrayContaining(EGRESS_LOG_COLUMNS.map((column) => `request_logs.${column}`)));

    const rows = db.prepare('SELECT * FROM request_logs').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('log-1');
    expect(rows[0]?.egress_airport_id).toBeNull();
    expect(rows[0]?.egress_attempts).toBeNull();

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'request_logs'")
      .all()
      .map((row) => String(row.name));
    expect(indexes).toContain('idx_request_logs_egress_airport');

    // A second boot must not try to add the same column again.
    expect(applyAdditiveColumnMigrations(db)).toEqual([]);
  });
});

describe('airports table rules', () => {
  let airportId: string;

  beforeEach(() => {
    prepareTestEnv();
    airportId = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake-token',
    }).id;
  });

  it('treats the airport name as unique case-insensitively', () => {
    expect(() =>
      createAirport({ name: 'alpha', subscriptionUrl: 'https://other.example.invalid/x' }),
    ).toThrow(AirportValidationError);
    // ... and the database itself is the second gate, so a race cannot slip through.
    expect(() =>
      execute(
        `INSERT INTO airports (id, name, subscription_url_enc, subscription_url_hint,
           enabled, auto_sync, sync_interval_min, node_count, created_at, updated_at)
         VALUES ('dup', 'ALPHA', 'x', 'x', 1, 1, 360, 0, 1, 1)`,
      ),
    ).toThrow(/UNIQUE constraint failed/);
    expect(count('SELECT COUNT(*) AS total FROM airports')).toBe(1);
  });

  it('empties the four child tables even with foreign keys OFF', () => {
    const node = createNode({
      airportId,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk1.example.invalid',
        port: 1080,
        credential: 'user:pass',
      },
    });
    const provider = createProvider({
      name: 'Pool',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    });
    execute(
      "INSERT INTO airport_sync_runs (id, airport_id, started_at, status, mode, actor) VALUES ('run-1', ?, 1, 'ok', 'apply', 'admin')",
      [airportId],
    );
    execute(
      "INSERT INTO airport_cursor (airport_id, scope, cursor, updated_at) VALUES (?, 'egress', 3, 1)",
      [airportId],
    );
    execute(
      'INSERT INTO provider_egress_airports (provider_id, airport_id, position) VALUES (?, ?, 0)',
      [provider.id, airportId],
    );
    execute(
      `INSERT INTO provider_egress (provider_id, mode, strategy, pinned_node_id,
         allow_direct_fallback, updated_at)
       VALUES (?, 'airport', 'round-robin', ?, 0, 1)`,
      [provider.id, node.id],
    );

    const db = getDb();
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      deleteAirport(airportId);
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }

    expect(count('SELECT COUNT(*) AS total FROM airports WHERE id = ?', [airportId])).toBe(0);
    expect(count('SELECT COUNT(*) AS total FROM airport_nodes WHERE airport_id = ?', [airportId])).toBe(0);
    expect(count('SELECT COUNT(*) AS total FROM airport_sync_runs WHERE airport_id = ?', [airportId])).toBe(0);
    expect(count('SELECT COUNT(*) AS total FROM airport_cursor WHERE airport_id = ?', [airportId])).toBe(0);
    expect(
      count('SELECT COUNT(*) AS total FROM provider_egress_airports WHERE airport_id = ?', [airportId]),
    ).toBe(0);
    expect(
      count('SELECT COUNT(*) AS total FROM provider_egress WHERE provider_id = ?', [provider.id]),
    ).toBe(1);
  });

  it('clears a pinned node when the node row is deleted', () => {
    const provider = createProvider({
      name: 'Pool',
      protocol: 'openai',
      baseUrl: 'https://upstream.example.invalid',
    });
    const node = createNode({
      airportId,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk1.example.invalid',
        port: 1080,
        credential: 'user:pass',
      },
    });
    execute(
      `INSERT INTO provider_egress (provider_id, mode, strategy, pinned_node_id,
         allow_direct_fallback, updated_at)
       VALUES (?, 'airport', 'failover', ?, 1, 1)`,
      [provider.id, node.id],
    );

    execute('DELETE FROM airport_nodes WHERE id = ?', [node.id]);

    const row = queryOne<{ pinned_node_id: string | null }>(
      'SELECT pinned_node_id FROM provider_egress WHERE provider_id = ?',
      [provider.id],
    );
    expect(row?.pinned_node_id).toBeNull();
  });
});
