import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ADDITIVE_COLUMNS,
  SCHEMA_DDL,
  applyAdditiveColumnMigrations,
  closeDb,
  columnExists,
  execute,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
  resetDbForTests,
  type SqliteDatabase,
} from '@/lib/db';
import { createUser, getUserById } from '@/lib/users';
import { DEFAULT_USER_TIER, USER_TIERS } from '@/lib/types';
import { TEST_MEMBER_PASSWORD, prepareTestEnv } from '../test-helpers';

/**
 * C-TIER / C-OWNERSHIP schema migration.
 *
 * The hard requirement is the *legacy* path: a database that already holds rows and
 * predates `users.tier` / `api_keys.owner_user_id` must gain the columns on boot,
 * keep every row, and survive the next boot without a "duplicate column name" error.
 * SQLite has no `ADD COLUMN IF NOT EXISTS`, so the whole point of these tests is that
 * the probe-then-alter migration is genuinely idempotent.
 */

const NOW = 1_700_000_000_000;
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

function columnsOf(table: string): string[] {
  return queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => String(row.name));
}

function tableNames(): string[] {
  return queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).map((row) => String(row.name));
}

function indexesOf(table: string): string[] {
  return queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?",
    [table],
  ).map((row) => String(row.name));
}

/**
 * `SCHEMA_DDL` with the additive columns removed: a byte-faithful stand-in for a
 * database created by the previous release.
 */
function legacyDdl(): string {
  return SCHEMA_DDL.replace(/CREATE TABLE IF NOT EXISTS skill_installations[\s\S]*$/, '')
    .split('\n')
    .filter((line) => !line.includes('owner_user_id TEXT'))
    // Only `users.tier` carries the default; `model_tier_grants.tier` must stay.
    .filter((line) => !line.includes("tier TEXT NOT NULL DEFAULT 'basic'"))
    .join('\n');
}

function openScratchDb(): SqliteDatabase {
  const { DatabaseSync } = loadSqliteModule();
  return new DatabaseSync(':memory:');
}

describe('model-tier schema: fresh database (C-TIER)', () => {
  it('creates models and model_tier_grants next to the existing tables', () => {
    getDb();
    expect(tableNames()).toEqual(
      expect.arrayContaining([
        'users',
        'api_keys',
        'models',
        'model_tier_grants',
        'providers',
        'request_logs',
        'settings',
      ]),
    );
  });

  it('declares users.tier and api_keys.owner_user_id', () => {
    getDb();
    expect(columnsOf('users')).toContain('tier');
    expect(columnsOf('api_keys')).toContain('owner_user_id');
    expect(columnsOf('models')).toEqual(
      expect.arrayContaining(['id', 'model_id', 'provider', 'note', 'enabled', 'created_at']),
    );
    expect(columnsOf('model_tier_grants')).toEqual(
      expect.arrayContaining(['model_id', 'tier', 'allowed']),
    );
  });

  it('indexes the tier column and both catalog tables', () => {
    getDb();
    expect(indexesOf('users')).toContain('idx_users_tier');
    expect(indexesOf('models')).toEqual(
      expect.arrayContaining(['idx_models_created_at', 'idx_models_enabled']),
    );
    expect(indexesOf('model_tier_grants')).toContain('idx_model_tier_grants_tier');
  });

  it('stores every tier value the contract documents and rejects anything else', () => {
    getDb();
    for (const tier of USER_TIERS) {
      expect(() =>
        execute(
          `INSERT INTO users
            (id, username, username_lower, display_name, password_hash,
               role, status, tier, created_at, updated_at, last_login_at)
           VALUES (?, ?, ?, NULL, 'hash', 'member', 'active', ?, ?, ?, NULL)`,
          [`id-${tier}`, `user-${tier}`, `user-${tier}`, tier, NOW, NOW],
        ),
      ).not.toThrow();
    }
    expect(() =>
      execute(
        `INSERT INTO users
          (id, username, username_lower, display_name, password_hash,
             role, status, tier, created_at, updated_at, last_login_at)
         VALUES ('bad', 'bad', 'bad', NULL, 'hash', 'member', 'active', 'platinum', ?, ?, NULL)`,
        [NOW, NOW],
      ),
    ).toThrow(/CHECK constraint failed/);
  });

  it('defaults users.tier to basic at the SQL level', () => {
    getDb();
    execute(
      `INSERT INTO users
        (id, username, username_lower, display_name, password_hash,
           role, status, created_at, updated_at, last_login_at)
       VALUES ('no-tier', 'no-tier', 'no-tier', NULL, 'hash', 'member', 'active', ?, ?, NULL)`,
      [NOW, NOW],
    );
    const row = queryOne<{ tier: string }>('SELECT tier FROM users WHERE id = ?', ['no-tier']);
    expect(row?.tier).toBe('basic');
  });
});

describe('model-tier schema: legacy database upgrade (idempotent ALTER)', () => {
  it('adds both columns to a populated legacy database without losing rows', () => {
    const db = openScratchDb();
    try {
      db.exec(legacyDdl());
      // The legacy schema really is the old one: neither column exists yet.
      expect(columnExists('users', 'tier', db)).toBe(false);
      expect(columnExists('api_keys', 'owner_user_id', db)).toBe(false);

      db.exec(`
        INSERT INTO users
          (id, username, username_lower, display_name, password_hash,
             role, status, created_at, updated_at, last_login_at)
        VALUES ('u-old', 'old', 'old', 'Old Timer', 'scrypt$hash', 'member', 'active', 1, 2, NULL);
        INSERT INTO api_keys (id, name, key_prefix, key_hash, created_at, last_used_at, revoked_at)
        VALUES ('k-old', 'legacy key', 'ar-0000000', 'digest', 3, NULL, NULL);
      `);

      const applied = applyAdditiveColumnMigrations(db);
      expect(applied).toEqual(expect.arrayContaining(['users.tier', 'api_keys.owner_user_id']));
      expect(columnExists('users', 'tier', db)).toBe(true);
      expect(columnExists('api_keys', 'owner_user_id', db)).toBe(true);

      const user = db.prepare('SELECT tier, username FROM users WHERE id = ?').get('u-old');
      expect(user?.tier).toBe('basic');
      expect(user?.username).toBe('old');

      const key = db.prepare('SELECT owner_user_id, name FROM api_keys WHERE id = ?').get('k-old');
      expect(key?.owner_user_id).toBeNull();
      expect(key?.name).toBe('legacy key');
    } finally {
      db.close();
    }
  });

  it('is a no-op on the second run and never raises a duplicate column error', () => {
    const db = openScratchDb();
    try {
      db.exec(legacyDdl());
      // Every later feature adds more additive columns; the assertion is that the two
      // legacy ones are applied here, not that no feature ever added another.
      expect(applyAdditiveColumnMigrations(db)).toEqual(
        expect.arrayContaining(['users.tier', 'api_keys.owner_user_id']),
      );
      expect(applyAdditiveColumnMigrations(db)).toEqual([]);
      expect(applyAdditiveColumnMigrations(db)).toEqual([]);
      expect(columnExists('users', 'tier', db)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('keeps the index creation safe on a legacy database', () => {
    const db = openScratchDb();
    try {
      db.exec(legacyDdl());
      applyAdditiveColumnMigrations(db);
      const index = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?")
        .get('idx_users_tier');
      expect(index?.name).toBe('idx_users_tier');
    } finally {
      db.close();
    }
  });

  it('declares every additive column once, with a definition per column', () => {
    const declared = ADDITIVE_COLUMNS.map((entry) => `${entry.table}.${entry.column}`);
    // The list is shared by every feature that adds a column, so the invariant under test
    // is "declared exactly once, each with a usable definition" - not the member count.
    // C-ROUTE-CORE appended the four route columns of `request_logs` to it.
    expect(new Set(declared).size).toBe(declared.length);
    expect(declared).toEqual(
      expect.arrayContaining([
        'api_keys.owner_user_id',
        'users.tier',
        'request_logs.route_id',
        'request_logs.route_model',
        'request_logs.upstream_model',
        'request_logs.attempts',
      ]),
    );
    for (const entry of ADDITIVE_COLUMNS) {
      expect(entry.definition).toContain(entry.column);
    }
  });

  it('survives a full restart: reopening the file re-runs the migration and keeps data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-tier-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'nested', 'aragon.db');
    process.env.DATABASE_PATH = file;

    closeDb();
    getDb();
    const user = createUser(
      { username: 'restart-member', password: TEST_MEMBER_PASSWORD, displayName: 'Restart' },
      NOW,
    );
    execute("UPDATE users SET tier = 'premium' WHERE id = ?", [user.id]);
    closeDb();

    // Second boot against the same file: DDL + migration run again.
    expect(() => getDb()).not.toThrow();
    expect(columnsOf('users')).toContain('tier');
    const reloaded = getUserById(user.id);
    expect(reloaded?.username).toBe('restart-member');
    expect(reloaded?.tier).toBe('premium');

    // Third boot: still quiet.
    expect(() => getDb()).not.toThrow();
    expect(getUserById(user.id)?.tier).toBe('premium');
  });
});

describe('model-tier schema: user tier defaults (C-TIER)', () => {
  it('creates a registered member with tier=basic', () => {
    const user = createUser({ username: 'registered', password: TEST_MEMBER_PASSWORD }, NOW);
    expect(user.tier).toBe(DEFAULT_USER_TIER);
    expect(user.tier).toBe('basic');
    expect(getUserById(user.id)?.tier).toBe('basic');
  });

  it('exposes tier first in the DTO contract, always as one of the three plans', () => {
    const user = createUser({ username: 'plans', password: TEST_MEMBER_PASSWORD }, NOW);
    expect(USER_TIERS).toContain(user.tier);
  });
});
