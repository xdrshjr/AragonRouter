import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_DDL, closeDb, getDb, loadSqliteModule } from '@/lib/db';
import { MEDIA_ADDITIVE_COLUMNS, MEDIA_SCHEMA_DDL } from '@/lib/media/schema';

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
  for (const { column } of MEDIA_ADDITIVE_COLUMNS) {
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
    for (const { column } of MEDIA_ADDITIVE_COLUMNS) expect(before.columns).not.toContain(column);
  });

  it('adds the ten tables and five columns to an old database and keeps its rows', () => {
    buildLegacyDatabase();
    const db = getDb(file);
    const after = inspect();
    for (const table of MEDIA_TABLES) expect(after.tables, `missing table ${table}`).toContain(table);
    for (const { column } of MEDIA_ADDITIVE_COLUMNS) expect(after.columns).toContain(column);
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

  it('gives request_logs 28 columns: the 23 it had plus the 5 media ones', () => {
    getDb(file);
    expect(inspect().columns).toHaveLength(28);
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
