import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_DDL, closeDb, getDb, loadSqliteModule } from '@/lib/db';
import {
  MEDIA_ADDITIVE_COLUMNS,
  MEDIA_ADDITIVE_COLUMN_INDEXES,
  MEDIA_SCHEMA_DDL,
} from '@/lib/media/schema';

const MEDIA_TABLES = [
  'capabilities',
  'capability_tier_grants',
  'capability_providers',
  'capability_credentials',
  'capability_provider_egress',
  'capability_provider_egress_airports',
  'capability_quotas',
  'capability_events',
  'media_assets',
  'media_jobs',
] as const;

/** The additive columns that live on `request_logs`; the others belong to other tables. */
const REQUEST_LOG_COLUMNS = MEDIA_ADDITIVE_COLUMNS.filter(
  (entry) => entry.table === 'request_logs',
);

let dir = '';
let file = '';

beforeEach(() => {
  closeDb();
  dir = mkdtempSync(join(tmpdir(), 'aragon-media-schema-'));
  file = join(dir, 'legacy.db');
});

afterEach(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Build a database the way the release before the media plane left it. */
function buildLegacyDatabase(): void {
  const { DatabaseSync } = loadSqliteModule();
  const legacy = new DatabaseSync(file);
  // SCHEMA_DDL ends with the media DDL; strip it to get the older schema.
  legacy.exec(SCHEMA_DDL.replace(MEDIA_SCHEMA_DDL, ''));
  // A fresh schema declares the additive columns too; drop them to look like an older file.
  for (const { column } of REQUEST_LOG_COLUMNS) {
    legacy.exec(`ALTER TABLE request_logs DROP COLUMN ${column}`);
  }
  legacy
    .prepare(
      `INSERT INTO request_logs (id, created_at, protocol, path, status, latency_ms)
       VALUES ('legacy-row', 1700000000000, 'openai', '/v1/chat/completions', 200, 42)`,
    )
    .run();
  legacy.close();
}

/** Inspect through a raw handle: the module-level helpers would open (and migrate) the file. */
function inspect(): { tables: string[]; columns: string[]; indexes: string[] } {
  const { DatabaseSync } = loadSqliteModule();
  const raw = new DatabaseSync(file);
  try {
    const names = (sql: string): string[] =>
      raw.prepare(sql).all().map((row) => String((row as { name: string }).name));
    return {
      tables: names("SELECT name FROM sqlite_master WHERE type = 'table'"),
      columns: names('SELECT name FROM pragma_table_info(\'request_logs\')'),
      indexes: names("SELECT name FROM sqlite_master WHERE type = 'index'"),
    };
  } finally {
    raw.close();
  }
}

describe('media schema migration', () => {
  it('starts from a legacy file that has none of the media tables or columns', () => {
    buildLegacyDatabase();
    const before = inspect();
    for (const table of MEDIA_TABLES) expect(before.tables).not.toContain(table);
    for (const { column } of REQUEST_LOG_COLUMNS) expect(before.columns).not.toContain(column);
  });

  it('adds the ten tables and six request_logs columns to an old database, keeping rows', () => {
    buildLegacyDatabase();
    const db = getDb(file);
    const after = inspect();
    for (const table of MEDIA_TABLES) expect(after.tables, `missing table ${table}`).toContain(table);
    for (const { column } of REQUEST_LOG_COLUMNS) expect(after.columns).toContain(column);
    // The partial indexes reference the new columns: they can only exist after the ALTER.
    expect(after.indexes).toContain('idx_request_logs_capability');
    expect(after.indexes).toContain('idx_request_logs_user');
    const row = db.prepare("SELECT id, capability, user_id FROM request_logs WHERE id = 'legacy-row'").get();
    expect(row).toEqual({ id: 'legacy-row', capability: null, user_id: null });
  });

  it('is idempotent: a second boot raises no duplicate-column error and changes nothing', () => {
    buildLegacyDatabase();
    getDb(file);
    closeDb();
    expect(() => getDb(file)).not.toThrow();
    const after = inspect();
    expect(after.columns.filter((name) => name === 'capability')).toHaveLength(1);
  });

  it('gives request_logs 32 columns: 23 older ones, 7 media ones, agent_applied and trace_id', () => {
    getDb(file);
    // C-TRACE added `trace_id`; the count is pinned so a column cannot appear unnoticed.
    expect(inspect().columns).toHaveLength(32);
  });

  it('adds error_detail to an old file so a media failure keeps its sentence', () => {
    buildLegacyDatabase();
    expect(inspect().columns).not.toContain('error_detail');
    getDb(file);
    const columns = inspect().columns;
    expect(columns).toContain('error_detail');
    expect(columns.filter((name) => name === 'error_detail')).toHaveLength(1);
  });

  describe('request_logs.capability_units (W3-5 a)', () => {
    it('is an additive INTEGER column that no index covers', () => {
      const entry = MEDIA_ADDITIVE_COLUMNS.find((item) => item.column === 'capability_units');
      expect(entry).toEqual({
        table: 'request_logs',
        column: 'capability_units',
        definition: 'capability_units INTEGER',
      });
      const indexed = MEDIA_ADDITIVE_COLUMN_INDEXES.filter((item) =>
        item.sql.includes('capability_units'),
      );
      expect(indexed).toEqual([]);
    });

    it('sits right after user_id in the table a fresh database creates', () => {
      getDb(file);
      const { columns } = inspect();
      expect(columns.indexOf('capability_units')).toBe(columns.indexOf('user_id') + 1);
    });

    it('is added to an old file, whose rows read NULL, and a second boot adds it only once', () => {
      buildLegacyDatabase();
      expect(inspect().columns).not.toContain('capability_units');
      getDb(file);
      closeDb();
      expect(() => getDb(file)).not.toThrow();
      expect(inspect().columns.filter((name) => name === 'capability_units')).toHaveLength(1);
      const { DatabaseSync } = loadSqliteModule();
      const raw = new DatabaseSync(file);
      try {
        const row = raw
          .prepare("SELECT capability_units AS units FROM request_logs WHERE id = 'legacy-row'")
          .get();
        expect(row).toEqual({ units: null });
      } finally {
        raw.close();
      }
    });
  });

  it('enforces the documented constraints', () => {
    const db = getDb(file);
    const insertCapability = (id: string, enabled: number): void => {
      db.prepare(
        'INSERT INTO capabilities (id, enabled, created_at, updated_at) VALUES (?, ?, 1, 1)',
      ).run(id, enabled);
    };
    expect(() => insertCapability('ai_image', 2)).toThrow();
    insertCapability('ai_image', 1);
    expect(() =>
      db
        .prepare(
          `INSERT INTO capability_providers (id, capability_id, preset, name, base_url, timeout_ms, created_at, updated_at)
           VALUES ('p1', 'ai_image', 'ark-seedream', 'a', 'https://x.test', 5, 1, 1)`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO media_assets (id, kind, mime, bytes, sha256, storage_path, origin, created_at)
           VALUES ('a1', 'document', 'text/plain', 1, 'x', 'x', 'generated', 1)`,
        )
        .run(),
    ).toThrow();
  });
});

describe('capability_providers alert columns (W3-3 / AC-42 8)', () => {
  const ALERT_DEFINITIONS = [
    { column: 'alert_level', definition: "alert_level TEXT NOT NULL DEFAULT 'ok'" },
    { column: 'alert_notified_at', definition: 'alert_notified_at INTEGER' },
    { column: 'alert_failures', definition: 'alert_failures INTEGER NOT NULL DEFAULT 0' },
  ];

  /** `name|type|notnull|default` per column, sorted: what a fresh and an old file must share. */
  function upstreamColumns(target: string = file): string[] {
    const { DatabaseSync } = loadSqliteModule();
    const raw = new DatabaseSync(target);
    try {
      return raw
        .prepare("SELECT * FROM pragma_table_info('capability_providers')")
        .all()
        .map((row) => {
          const info = row as { name: string; type: string; notnull: number; dflt_value: unknown };
          return `${info.name}|${info.type}|${info.notnull}|${String(info.dflt_value)}`;
        })
        .sort();
    } finally {
      raw.close();
    }
  }

  /** The file the first tranche of the media plane left: upstreams exist, alert columns do not. */
  function buildFirstTrancheDatabase(): void {
    const { DatabaseSync } = loadSqliteModule();
    const old = new DatabaseSync(file);
    old.exec(SCHEMA_DDL);
    for (const { column } of ALERT_DEFINITIONS) {
      old.exec(`ALTER TABLE capability_providers DROP COLUMN ${column}`);
    }
    old.exec("INSERT INTO capabilities (id, created_at, updated_at) VALUES ('ai_image', 1, 1)");
    old.exec(
      `INSERT INTO capability_providers
         (id, capability_id, preset, name, base_url, created_at, updated_at)
       VALUES ('p-old', 'ai_image', 'ark-seedream', 'Old', 'https://x.test', 1, 1)`,
    );
    old.close();
  }

  it('declares the three columns twice: in the DDL and as additive columns, in one shape', () => {
    const additive = MEDIA_ADDITIVE_COLUMNS.filter(
      (entry) => entry.table === 'capability_providers',
    );
    expect(additive).toEqual(
      ALERT_DEFINITIONS.map((entry) => ({ table: 'capability_providers', ...entry })),
    );
    for (const { definition } of ALERT_DEFINITIONS) expect(MEDIA_SCHEMA_DDL).toContain(definition);
  });

  it('gives a fresh database 23 upstream columns whose alert state starts quiet', () => {
    const db = getDb(file);
    expect(upstreamColumns()).toHaveLength(23);
    db.exec("INSERT INTO capabilities (id, created_at, updated_at) VALUES ('ai_image', 1, 1)");
    db.exec(
      `INSERT INTO capability_providers
         (id, capability_id, preset, name, base_url, created_at, updated_at)
       VALUES ('p1', 'ai_image', 'ark-seedream', 'New', 'https://x.test', 1, 1)`,
    );
    expect(
      db
        .prepare('SELECT alert_level, alert_notified_at, alert_failures FROM capability_providers')
        .get(),
    ).toEqual({ alert_level: 'ok', alert_notified_at: null, alert_failures: 0 });
  });

  it('adds the columns to an upgraded database, keeping its upstream rows quiet', () => {
    buildFirstTrancheDatabase();
    expect(upstreamColumns()).toHaveLength(20);
    const db = getDb(file);
    expect(upstreamColumns()).toHaveLength(23);
    expect(
      db
        .prepare(
          `SELECT name, alert_level, alert_notified_at, alert_failures
             FROM capability_providers WHERE id = 'p-old'`,
        )
        .get(),
    ).toEqual({ name: 'Old', alert_level: 'ok', alert_notified_at: null, alert_failures: 0 });
  });

  it('is idempotent: a second boot raises no duplicate-column error', () => {
    buildFirstTrancheDatabase();
    getDb(file);
    closeDb();
    expect(() => getDb(file)).not.toThrow();
    expect(upstreamColumns()).toHaveLength(23);
  });

  it('ends an upgraded and a fresh database with identical upstream columns', () => {
    const freshFile = join(dir, 'fresh.db');
    getDb(freshFile);
    const fresh = upstreamColumns(freshFile);
    closeDb();
    buildFirstTrancheDatabase();
    getDb(file);
    expect(upstreamColumns()).toEqual(fresh);
  });
});
