import { describe, expect, it } from 'vitest';
import { ADDITIVE_COLUMNS, SCHEMA_DDL } from '@/lib/db';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

const ALERT_COLUMNS = ['alert_level', 'alert_notified_at', 'alert_failures'];

function providerColumns(db: InstanceType<typeof DatabaseSync>): string[] {
  const rows = db.prepare('PRAGMA table_info(providers)').all() as Array<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
  }>;
  return rows.map((row) => `${row.name}|${row.type}|${row.notnull}|${row.dflt_value}`).sort();
}

describe('webhook alert columns (v4)', () => {
  it('a fresh database and an upgraded iteration-2 database end with identical provider columns', () => {
    const fresh = new DatabaseSync(':memory:');
    fresh.exec(SCHEMA_DDL);

    // An iteration-2 database: the providers table as it was before the alert columns.
    const legacy = new DatabaseSync(':memory:');
    const withoutAlerts = SCHEMA_DDL.replace(
      /,\s*alert_level TEXT NOT NULL DEFAULT 'ok',\s*alert_notified_at INTEGER,\s*alert_failures INTEGER NOT NULL DEFAULT 0/,
      '',
    );
    expect(withoutAlerts).not.toBe(SCHEMA_DDL);
    legacy.exec(withoutAlerts);
    expect(providerColumns(legacy).some((entry) => entry.startsWith('alert_level'))).toBe(false);
    for (const column of ADDITIVE_COLUMNS.filter((entry) => entry.table === 'providers')) {
      const present = providerColumns(legacy).some((entry) => entry.startsWith(`${column.column}|`));
      if (!present) legacy.exec(`ALTER TABLE providers ADD COLUMN ${column.definition}`);
    }
    expect(providerColumns(legacy)).toEqual(providerColumns(fresh));
  });

  it('declares every alert column additively with a safe default', () => {
    for (const name of ALERT_COLUMNS) {
      const entry = ADDITIVE_COLUMNS.find((column) => column.table === 'providers' && column.column === name);
      expect(entry, name).toBeDefined();
    }
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA_DDL);
    db.exec(
      "INSERT INTO providers (id, name, protocol, base_url, api_key_enc, created_at) VALUES ('p','n','openai','https://x.test','',1)",
    );
    expect(db.prepare('SELECT alert_level, alert_notified_at, alert_failures FROM providers').get()).toEqual({
      alert_level: 'ok',
      alert_notified_at: null,
      alert_failures: 0,
    });
  });
});
