import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as registerRoute from '@/app/api/auth/register/route';
import {
  createApiKeyForActor,
  findActiveApiKeyRecord,
  getApiKey,
  getApiKeyForActor,
  listApiKeysForActor,
  revokeApiKeyForActor,
  type KeyActor,
} from '@/lib/apikeys';
import {
  applyAdditiveColumnMigrations,
  closeDb,
  columnExists,
  execute,
  getDb,
  loadSqliteModule,
  queryAll,
  queryOne,
} from '@/lib/db';
import {
  assertModelAllowedFor,
  listModels,
  resolveKeyAccess,
  setTierGrant,
  upsertModel,
} from '@/lib/model-catalog';
import {
  createUser,
  deleteUser,
  findUserByUsername,
  getUserById,
  listUsers,
  updateUser,
} from '@/lib/users';
import { USER_TIERS, type UserTier } from '@/lib/types';
import { BASE_URL, registerPayload } from '../user-api/harness';
import { TEST_MEMBER_PASSWORD, jsonRequest, prepareTestEnv, readJson } from '../test-helpers';

/**
 * Cross-module boundary tests for the tier foundation (C-TIER / C-CATALOG /
 * C-OWNERSHIP / C-ACCESS).
 *
 * The four sibling suites pin one module each. This one pins the *seams* the later work
 * packages consume, and nothing here can be proven from a single module:
 *
 *  1. `getDb()` on a database file written by the previous release (only the two legacy
 *     tables, neither additive column, no catalog tables) upgrades in place, keeps every
 *     row, and stays quiet on the boot after that.
 *  2. `POST /api/auth/register` -> `users.createUser` -> `users.tier`: a client cannot
 *     choose its own plan, whatever it puts in the request body.
 *  3. `apikeys.findActiveApiKeyRecord` -> `model-catalog.resolveKeyAccess` ->
 *     `model-catalog.assertModelAllowedFor`: the exact chain `enforce` runs per relay.
 *  4. No credential material (plaintext key, key hash, password hash) escapes the DTOs
 *     this work package produces.
 */

const NOW = 1_700_000_000_000;
const tempDirs: string[] = [];

/**
 * The `users` / `api_keys` DDL of the release that predates C-TIER and C-OWNERSHIP.
 *
 * Hand-written on purpose: it is the *old* shape, so the upgrade path is what gets
 * exercised (`SCHEMA_DDL` is expected to create everything else on the same boot).
 */
const LEGACY_DDL = `
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);
`.trim();

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  // Windows keeps an exclusive handle on an open SQLite file: close before deleting.
  closeDb();
  delete process.env.DATABASE_PATH;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Write a populated database file in the pre-tier shape and return its path. */
function writeLegacyDatabaseFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-tier-boundary-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'nested', 'aragon.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { DatabaseSync } = loadSqliteModule();
  const db = new DatabaseSync(file);
  try {
    db.exec(LEGACY_DDL);
    db.exec(`
      INSERT INTO users
        (id, username, username_lower, display_name, password_hash,
           role, status, created_at, updated_at, last_login_at)
      VALUES ('u-legacy', 'legacy-admin', 'legacy-admin', 'Legacy Admin', 'scrypt$legacy',
              'admin', 'active', 10, 20, NULL);

      INSERT INTO api_keys (id, name, key_prefix, key_hash, created_at, last_used_at, revoked_at)
      VALUES ('k-live', 'legacy live key', 'ar-0000000000', 'digest-live', 30, 55, NULL),
             ('k-dead', 'legacy revoked key', 'ar-1111111111', 'digest-dead', 40, NULL, 60);
    `);
  } finally {
    db.close();
  }
  return file;
}

function hasTable(name: string): boolean {
  return (
    queryOne<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [
      name,
    ]) !== undefined
  );
}

function actorFor(user: { id: string }, role: 'admin' | 'member'): KeyActor {
  return { userId: user.id, role };
}

describe('boundary: boot of a database file written by the previous release', () => {
  it('adds both columns and the catalog tables without losing a single row', () => {
    process.env.DATABASE_PATH = writeLegacyDatabaseFile();
    closeDb();

    // The only boot path the server has: DDL + probe-then-alter migrations.
    getDb();

    expect(columnExists('users', 'tier')).toBe(true);
    expect(columnExists('api_keys', 'owner_user_id')).toBe(true);
    // Both catalog tables are new: `CREATE TABLE IF NOT EXISTS` has to create them.
    expect(hasTable('models')).toBe(true);
    expect(hasTable('model_tier_grants')).toBe(true);

    const legacyUser = queryOne<{ tier: string; display_name: string; password_hash: string }>(
      'SELECT tier, display_name, password_hash FROM users WHERE id = ?',
      ['u-legacy'],
    );
    // Existing rows are backfilled to the documented default, nothing else changes.
    expect(legacyUser).toEqual({
      tier: 'basic',
      display_name: 'Legacy Admin',
      password_hash: 'scrypt$legacy',
    });

    const keys = queryAll<{
      id: string;
      owner_user_id: string | null;
      last_used_at: number | null;
      revoked_at: number | null;
    }>('SELECT id, owner_user_id, last_used_at, revoked_at FROM api_keys ORDER BY id');
    expect(keys).toEqual([
      { id: 'k-dead', owner_user_id: null, last_used_at: null, revoked_at: 60 },
      { id: 'k-live', owner_user_id: null, last_used_at: 55, revoked_at: null },
    ]);
  });

  it('enforces the documented plan names through the column the ALTER added', () => {
    process.env.DATABASE_PATH = writeLegacyDatabaseFile();
    closeDb();
    getDb();

    for (const tier of USER_TIERS) {
      expect(() =>
        execute('UPDATE users SET tier = ? WHERE id = ?', [tier, 'u-legacy']),
      ).not.toThrow();
    }
    expect(() =>
      execute('UPDATE users SET tier = ? WHERE id = ?', ['platinum', 'u-legacy']),
    ).toThrow(/CHECK constraint failed/);
    expect(getUserById('u-legacy')?.tier).toBe('premium');
  });

  it('walks filter, ownership and access over the migrated rows after a restart', () => {
    process.env.DATABASE_PATH = writeLegacyDatabaseFile();
    closeDb();
    getDb();

    const legacyAdmin = findUserByUsername('legacy-admin');
    expect(legacyAdmin?.tier).toBe('basic');
    updateUser(legacyAdmin!.id, { tier: 'premium' }, NOW);

    const member = createUser(
      { username: 'post-migration-member', password: TEST_MEMBER_PASSWORD },
      NOW + 1_000,
    );
    expect(member.tier).toBe('basic');

    // Second boot: the migration is a no-op and the row keeps the plan an admin chose.
    closeDb();
    getDb();
    expect(applyAdditiveColumnMigrations(getDb())).toEqual([]);
    expect(getUserById(legacyAdmin!.id)?.tier).toBe('premium');
    expect(queryAll('SELECT id FROM api_keys')).toHaveLength(2);

    // The tier filter works on rows that predate the column.
    expect(listUsers({ tier: 'premium' }).data.map((user) => user.username)).toEqual([
      'legacy-admin',
    ]);

    // Pre-migration keys are system level: an admin sees them, a member never does.
    const adminActor = actorFor(legacyAdmin!, 'admin');
    const memberActor = actorFor(member, 'member');
    expect(listApiKeysForActor(adminActor).map((key) => key.id).sort()).toEqual([
      'k-dead',
      'k-live',
    ]);
    expect(listApiKeysForActor(memberActor)).toEqual([]);

    const legacyKey = getApiKey('k-live');
    expect(legacyKey?.ownerUserId).toBeNull();
    expect(legacyKey?.ownerUsername).toBeNull();
    expect(resolveKeyAccess(legacyKey!)).toEqual({ tier: null, restricted: false, userId: null });
  });
});

describe('boundary: registration cannot choose a tier (route -> users -> db)', () => {
  it('ignores the tier and role a client puts in the sign-up body', async () => {
    const response = await registerRoute.POST(
      jsonRequest(`${BASE_URL}/api/auth/register`, {
        body: {
          ...registerPayload({ username: 'tier-sneak' }),
          tier: 'premium',
          role: 'admin',
        },
      }),
    );

    expect(response.status).toBe(201);
    const body = await readJson<{
      data: { user: { username: string; tier: string; role: string } };
    }>(response);
    expect(body.data.user.tier).toBe('basic');
    expect(body.data.user.role).toBe('member');

    // The stored row, not just the response, is basic: a registrant cannot self-promote.
    expect(
      queryOne<{ tier: string; role: string }>(
        'SELECT tier, role FROM users WHERE username_lower = ?',
        ['tier-sneak'],
      ),
    ).toEqual({ tier: 'basic', role: 'member' });
    expect(findUserByUsername('tier-sneak')?.tier).toBe('basic');
  });

  it('ignores an unrecognised tier instead of failing the sign-up', async () => {
    const response = await registerRoute.POST(
      jsonRequest(`${BASE_URL}/api/auth/register`, {
        body: { ...registerPayload({ username: 'tier-garbage' }), tier: 'platinum' },
      }),
    );

    expect(response.status).toBe(201);
    expect(findUserByUsername('tier-garbage')?.tier).toBe('basic');
  });
});

describe('boundary: credential -> access -> model decision (the chain enforce runs)', () => {
  interface ChainActors {
    admin: KeyActor;
    member: KeyActor;
    premium: KeyActor;
  }

  function seedActors(): ChainActors {
    const admin = createUser(
      { username: 'chain-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const member = createUser(
      { username: 'chain-member', password: TEST_MEMBER_PASSWORD },
      NOW,
    );
    const premium = createUser(
      { username: 'chain-premium', password: TEST_MEMBER_PASSWORD, tier: 'premium' },
      NOW,
    );
    return {
      admin: { userId: admin.id, role: 'admin' },
      member: { userId: member.id, role: 'member' },
      premium: { userId: premium.id, role: 'member' },
    };
  }

  /** Deny a model for exactly the listed tiers, the way the admin matrix does. */
  function closeFor(modelId: string, deniedTiers: UserTier[]): void {
    upsertModel({ modelId }, NOW);
    for (const tier of USER_TIERS) setTierGrant(modelId, tier, !deniedTiers.includes(tier));
  }

  /** One relay decision: authenticate the plaintext, resolve the scope, judge the model. */
  function decide(plaintext: string, model: unknown) {
    const record = findActiveApiKeyRecord(plaintext);
    if (!record) return null;
    const access = resolveKeyAccess(record);
    return { access, verdict: assertModelAllowedFor(access, model) };
  }

  it('follows the account through promotion, revocation, admin and system keys', () => {
    const { admin, member } = seedActors();
    closeFor('chain-gated', ['basic']);

    const memberKey = createApiKeyForActor('chain-member', member, 'key-chain-member', {}, NOW);
    const before = decide(memberKey.key, 'chain-gated');
    expect(before?.access).toEqual({ tier: 'basic', restricted: true, userId: member.userId });
    expect(before?.verdict.ok).toBe(false);

    // The same plaintext key follows the account: no re-issue, no restart.
    updateUser(member.userId, { tier: 'standard' }, NOW + 1_000);
    const promoted = decide(memberKey.key, 'chain-gated');
    expect(promoted?.access.tier).toBe('standard');
    expect(promoted?.verdict).toEqual({ ok: true });

    const adminKey = createApiKeyForActor(
      'chain-admin',
      admin,
      'key-chain-admin',
      { ownerUserId: admin.userId },
      NOW,
    );
    expect(decide(adminKey.key, 'chain-gated')?.access).toEqual({
      tier: null,
      restricted: false,
      userId: admin.userId,
    });

    const systemKey = createApiKeyForActor('chain-system', admin, 'key-chain-system', {}, NOW);
    expect(decide(systemKey.key, 'chain-gated')?.access).toEqual({
      tier: null,
      restricted: false,
      userId: null,
    });

    expect(revokeApiKeyForActor('key-chain-member', member, NOW + 2_000)).toBe(true);
    expect(decide(memberKey.key, 'chain-gated')).toBeNull();
  });

  it('lets a premium account through the matrix the basic account is refused by', () => {
    const { premium } = seedActors();
    closeFor('chain-premium-only', ['basic', 'standard']);

    const key = createApiKeyForActor('chain-premium', premium, 'key-chain-premium', {}, NOW);
    const decision = decide(key.key, 'chain-premium-only');
    expect(decision?.access).toEqual({ tier: 'premium', restricted: true, userId: premium.userId });
    expect(decision?.verdict).toEqual({ ok: true });
  });

  // RT-1: `deleteUser` now revokes the account's keys, so the chain no longer finds one.
  it('stops authenticating the keys of a deleted account', () => {
    const { member } = seedActors();
    closeFor('chain-premium-only', ['basic', 'standard']);

    const key = createApiKeyForActor('chain-deleted', member, 'key-chain-deleted', {}, NOW);
    expect(deleteUser(member.userId)).toBe(true);

    expect(decide(key.key, 'chain-premium-only')).toBeNull();
  });

  // Second line of defence for a key the revocation never reached (an account deleted before
  // RT-1 was fixed): the access resolver itself still fails closed to the lowest tier.
  it('fails closed when the owning account disappeared, never widening to system access', () => {
    const { member } = seedActors();
    closeFor('chain-premium-only', ['basic', 'standard']);

    const key = createApiKeyForActor('chain-orphan', member, 'key-chain-orphan', {}, NOW);
    execute('DELETE FROM user_sessions WHERE user_id = ?', [member.userId]);
    execute('DELETE FROM users WHERE id = ?', [member.userId]);

    const decision = decide(key.key, 'chain-premium-only');
    expect(decision?.access).toEqual({ tier: 'basic', restricted: true, userId: member.userId });
    expect(decision?.verdict.ok).toBe(false);
    // The key still authenticates; only the tier check applies (default open on unknown).
    expect(decision?.verdict).not.toBeNull();
    expect(decide(key.key, 'never-catalogued')?.verdict).toEqual({ ok: true });
  });

  it('keeps a disabled account restricted to its plan instead of widening it', () => {
    const { member } = seedActors();
    closeFor('chain-premium-only', ['basic', 'standard']);
    const key = createApiKeyForActor('chain-disabled', member, 'key-chain-disabled', {}, NOW);

    updateUser(member.userId, { status: 'disabled' }, NOW + 1_000);

    const decision = decide(key.key, 'chain-premium-only');
    expect(decision?.access).toEqual({ tier: 'basic', restricted: true, userId: member.userId });
    expect(decision?.verdict.ok).toBe(false);
  });

  it('leaves unknown and ungranted models open for a restricted key (default open)', () => {
    const { member } = seedActors();
    const key = createApiKeyForActor('chain-open', member, 'key-chain-open', {}, NOW);
    upsertModel({ modelId: 'chain-partial' }, NOW);
    execute("DELETE FROM model_tier_grants WHERE model_id = 'chain-partial' AND tier = 'basic'");

    expect(decide(key.key, 'not-in-the-catalog')?.verdict).toEqual({ ok: true });
    expect(decide(key.key, 'chain-partial')?.verdict).toEqual({ ok: true });
    expect(decide(key.key, undefined)?.verdict).toEqual({ ok: true });
  });
});

describe('boundary: no credential material escapes the DTOs', () => {
  const API_KEY_FIELDS = [
    'createdAt',
    'id',
    'keyPrefix',
    'lastUsedAt',
    'name',
    'ownerUserId',
    'ownerUsername',
    'revokedAt',
  ];

  it('keeps the plaintext key and its digest out of every key DTO', () => {
    const member = createUser(
      { username: 'hygiene-member', password: TEST_MEMBER_PASSWORD },
      NOW,
    );
    const actor = actorFor(member, 'member');
    const created = createApiKeyForActor('hygiene', actor, 'key-hygiene', {}, NOW);
    const stored = queryOne<{ key_hash: string }>(
      'SELECT key_hash FROM api_keys WHERE id = ?',
      ['key-hygiene'],
    );

    const payloads = [
      created.public,
      getApiKeyForActor('key-hygiene', actor),
      ...listApiKeysForActor(actor),
    ];
    for (const payload of payloads) {
      expect(payload).not.toBeNull();
      expect(Object.keys(payload!).sort()).toEqual(API_KEY_FIELDS);
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain(created.key);
      expect(serialized).not.toContain(stored!.key_hash);
    }
    expect(Object.keys(created).sort()).toEqual(['key', 'public']);
  });

  it('returns only id, name and owner from the record a relay authenticates with', () => {
    const member = createUser({ username: 'record-member', password: TEST_MEMBER_PASSWORD }, NOW);
    const actor = actorFor(member, 'member');
    const created = createApiKeyForActor('record', actor, 'key-record', {}, NOW);
    const record = findActiveApiKeyRecord(created.key);

    expect(Object.keys(record!).sort()).toEqual(['id', 'name', 'ownerUserId']);
    expect(JSON.stringify(record)).not.toContain(created.key);
    expect(resolveKeyAccess(record!)).toEqual({
      tier: 'basic',
      restricted: true,
      userId: member.id,
    });
  });

  it('never renders a password hash or a catalog secret in the DTOs it builds', () => {
    const member = createUser({ username: 'dto-member', password: TEST_MEMBER_PASSWORD }, NOW);
    const hash = queryOne<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      [member.id],
    )!.password_hash;

    const userPayloads = [member, getUserById(member.id), ...listUsers().data];
    for (const payload of userPayloads) {
      expect(Object.keys(payload!).sort()).toEqual([
        'createdAt',
        'displayName',
        'id',
        'lastLoginAt',
        'role',
        'status',
        'tier',
        'updatedAt',
        'username',
      ]);
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain(hash);
      expect(serialized).not.toContain(TEST_MEMBER_PASSWORD);
    }

    upsertModel({ modelId: 'dto-model', provider: 'anthropic', note: 'catalogue row' }, NOW);
    for (const model of listModels()) {
      expect(Object.keys(model).sort()).toEqual([
        'createdAt',
        'enabled',
        'grants',
        'id',
        'modelId',
        'note',
        'provider',
      ]);
    }
  });
});

describe('boundary: catalog wiring the later work packages rely on', () => {
  it('cascades the grant rows when a catalog entry is removed', () => {
    const model = upsertModel({ modelId: 'cascade-me' }, NOW);
    setTierGrant('cascade-me', 'basic', false);
    expect(
      queryAll('SELECT tier FROM model_tier_grants WHERE model_id = ?', ['cascade-me']),
    ).toHaveLength(3);

    execute('DELETE FROM models WHERE id = ?', [model.id]);

    expect(queryAll('SELECT tier FROM model_tier_grants WHERE model_id = ?', ['cascade-me']))
      .toEqual([]);
  });

  it('refuses a duplicate model_id at the SQL level, so a sync cannot fork a model', () => {
    const first = upsertModel({ modelId: 'unique-model' }, NOW);
    expect(() =>
      execute(
        'INSERT INTO models (id, model_id, provider, note, enabled, created_at) ' +
          "VALUES ('other-id', 'unique-model', NULL, NULL, 1, ?)",
        [NOW],
      ),
    ).toThrow(/UNIQUE constraint failed/);
    expect(upsertModel({ modelId: 'unique-model' }, NOW + 5).id).toBe(first.id);
  });
});
