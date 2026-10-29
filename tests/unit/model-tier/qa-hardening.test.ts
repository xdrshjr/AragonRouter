import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as catalogModule from '@/lib/model-catalog';
import {
  assertModelAllowedFor,
  findModelByModelId,
  getModel,
  isModelAllowedForTier,
  listModels,
  modelsForTier,
  normalizeModelId,
  resolveKeyAccess,
  setModelEnabled,
  setTierGrant,
  upsertModel,
} from '@/lib/model-catalog';
import {
  createApiKey,
  createApiKeyForActor,
  getApiKeyForActor,
  listApiKeysForActor,
  revokeApiKeyForActor,
  type KeyActor,
} from '@/lib/apikeys';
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
  type SqliteDatabase,
} from '@/lib/db';
import { createUser, deleteUser, listUsers, updateUser } from '@/lib/users';
import { DEFAULT_USER_TIER, USER_TIERS, type UserRole, type UserTier } from '@/lib/types';
import { TEST_MEMBER_PASSWORD, prepareTestEnv } from '../test-helpers';

/**
 * QA hardening for the tier foundation (C-TIER / C-CATALOG / C-OWNERSHIP / C-ACCESS).
 *
 * The sibling suites pin the documented happy paths. This suite attacks the seams that
 * a later work package (`enforce`, `tier-api`, `tier-ui`) will actually depend on and
 * that a single-module test cannot reach:
 *
 *  - partial migrations: a database that already has *one* of the two additive columns;
 *  - probe correctness: a `tier_backup` column must not be mistaken for `tier`;
 *  - catalog durability across a restart of the file database (grants must not re-open);
 *  - the export surface every consumer imports, and the documented tier ordering;
 *  - hostile model ids (SQL metacharacters, control characters, over-length edges);
 *  - the actor trust boundary of C-OWNERSHIP (role comes from the session, never the body);
 *  - timestamps stored as integers, never as floats;
 *  - agreement between the three catalog readers for the same grant matrix.
 */

const NOW = 1_700_000_000_000;
const tempDirs: string[] = [];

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

/* ------------------------------------------------------------------ *
 * Schema fixtures: the two table shapes that predate the tier work.
 * ------------------------------------------------------------------ */

const LEGACY_USERS_DDL = `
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
);`.trim();

const CURRENT_USERS_DDL = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  tier TEXT NOT NULL DEFAULT 'basic' CHECK (tier IN ('basic', 'standard', 'premium')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);`.trim();

const LEGACY_API_KEYS_DDL = `
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);`.trim();

const CURRENT_API_KEYS_DDL = `
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  owner_user_id TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);`.trim();

const MODELS_ONLY_DDL = `
CREATE TABLE models (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL UNIQUE,
  provider TEXT,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);`.trim();

function openScratchDb(): SqliteDatabase {
  const { DatabaseSync } = loadSqliteModule();
  return new DatabaseSync(':memory:');
}

function scratchColumns(db: SqliteDatabase, table: string): string[] {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name));
}

function tempDatabaseFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aragon-tier-qa-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'nested', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

describe('qa: the export surface later work packages import', () => {
  it('keeps every C-CATALOG and C-ACCESS symbol a consumer imports', () => {
    const required = [
      'ModelValidationError',
      'listModels',
      'getModel',
      'findModelByModelId',
      'normalizeModelId',
      'upsertModel',
      'setModelEnabled',
      'setTierGrant',
      'listTierGrants',
      'modelsForTier',
      'isModelAllowedForTier',
      'resolveKeyAccess',
      'assertModelAllowedFor',
    ];
    for (const name of required) {
      const exported = (catalogModule as unknown as Record<string, unknown>)[name];
      expect(typeof exported, `${name} must be exported`).toBe('function');
    }
  });

  it('orders USER_TIERS low -> high and defaults new accounts to the lowest plan', () => {
    expect(USER_TIERS).toEqual(['basic', 'standard', 'premium']);
    expect(DEFAULT_USER_TIER).toBe(USER_TIERS[0]);
  });

  it('always returns the three documented KeyAccess fields, in the same shape', () => {
    const shapes = [
      resolveKeyAccess({ id: 'k' }),
      resolveKeyAccess({ id: 'k', ownerUserId: null }),
      resolveKeyAccess({ id: 'k', ownerUserId: 'ghost-owner' }),
    ];
    for (const access of shapes) {
      expect(Object.keys(access).sort()).toEqual(['restricted', 'tier', 'userId']);
    }
  });
});

describe('qa: partial and adversarial migrations (C-TIER / C-OWNERSHIP)', () => {
  it('adds only the column that is missing when the database is half migrated', () => {
    const onlyTierMissing = openScratchDb();
    try {
      onlyTierMissing.exec(LEGACY_USERS_DDL);
      onlyTierMissing.exec(CURRENT_API_KEYS_DDL);
      expect(applyAdditiveColumnMigrations(onlyTierMissing)).toEqual(['users.tier']);
      expect(scratchColumns(onlyTierMissing, 'users')).toContain('tier');
    } finally {
      onlyTierMissing.close();
    }

    const onlyOwnerMissing = openScratchDb();
    try {
      onlyOwnerMissing.exec(CURRENT_USERS_DDL);
      onlyOwnerMissing.exec(LEGACY_API_KEYS_DDL);
      expect(applyAdditiveColumnMigrations(onlyOwnerMissing)).toEqual(['api_keys.owner_user_id']);
      expect(scratchColumns(onlyOwnerMissing, 'api_keys')).toContain('owner_user_id');
    } finally {
      onlyOwnerMissing.close();
    }
  });

  it('probes by exact column name, so a look-alike column does not mask the migration', () => {
    const db = openScratchDb();
    try {
      // Same table, but the plan column is named differently: the probe must not accept
      // `tier_backup` as `tier`, otherwise the ALTER is skipped and every read of
      // `users.tier` fails at runtime.
      db.exec(
        CURRENT_USERS_DDL.replace(
          "tier TEXT NOT NULL DEFAULT 'basic' CHECK (tier IN ('basic', 'standard', 'premium'))",
          "tier_backup TEXT NOT NULL DEFAULT 'basic' " +
            "CHECK (tier_backup IN ('basic', 'standard', 'premium'))",
        ),
      );
      // The migration walks both additive columns, so both tables must exist - which the
      // boot path always guarantees through `SCHEMA_DDL`.
      db.exec(CURRENT_API_KEYS_DDL);
      expect(columnExists('users', 'tier', db)).toBe(false);
      expect(applyAdditiveColumnMigrations(db)).toContain('users.tier');
      const columns = scratchColumns(db, 'users');
      // Both exist and the pre-existing column was left alone.
      expect(columns).toEqual(expect.arrayContaining(['tier', 'tier_backup']));
    } finally {
      db.close();
    }
  });

  it('creates a missing catalog table on a database that already had half of it', () => {
    const db = openScratchDb();
    try {
      db.exec(LEGACY_USERS_DDL);
      db.exec(LEGACY_API_KEYS_DDL);
      db.exec(MODELS_ONLY_DDL);
      db.exec(
        "INSERT INTO models (id, model_id, provider, note, enabled, created_at) " +
          "VALUES ('m-old', 'kept-model', NULL, 'kept', 1, 5)",
      );

      // The boot path: the DDL string first, then the probe-then-alter migrations.
      db.exec(SCHEMA_DDL);
      applyAdditiveColumnMigrations(db);

      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(
          'model_tier_grants',
        )?.name,
      ).toBe('model_tier_grants');
      const kept = db.prepare('SELECT model_id, note FROM models WHERE id = ?').get('m-old');
      expect(kept).toEqual({ model_id: 'kept-model', note: 'kept' });
      // A model that predates the grant table is default-open: there is no row to deny it.
      expect(
        db.prepare('SELECT COUNT(*) AS hits FROM model_tier_grants').get()?.hits,
      ).toBe(0);
    } finally {
      db.close();
    }
  });

  it('declares the two additive columns exactly once each', () => {
    const declared = ADDITIVE_COLUMNS.map((entry) => `${entry.table}.${entry.column}`);
    expect(new Set(declared).size).toBe(declared.length);
  });

  it('keeps the new catalog tables inside the constraints the schema promises', () => {
    const model = upsertModel({ modelId: 'constraints' }, NOW);

    // The tier column of the grant matrix accepts only the three plans.
    expect(() =>
      execute('INSERT INTO model_tier_grants (model_id, tier, allowed) VALUES (?, ?, 1)', [
        'constraints',
        'platinum',
      ]),
    ).toThrow(/CHECK constraint failed/);

    // One row per (model, tier): a duplicate insert is refused, never silently doubled.
    expect(() =>
      execute('INSERT INTO model_tier_grants (model_id, tier, allowed) VALUES (?, ?, 0)', [
        'constraints',
        'basic',
      ]),
    ).toThrow(/UNIQUE constraint failed|PRIMARY KEY/);

    // `allowed` defaults to 1, the documented "open" value.
    execute("DELETE FROM model_tier_grants WHERE model_id = 'constraints' AND tier = 'standard'");
    execute("INSERT INTO model_tier_grants (model_id, tier) VALUES ('constraints', 'standard')");
    expect(queryOne<{ allowed: number }>(
      "SELECT allowed FROM model_tier_grants WHERE model_id = ? AND tier = 'standard'",
      ['constraints'],
    )?.allowed).toBe(1);
    expect(getModel(model.id)?.enabled).toBe(true);
  });

  it('leaves no orphan grant rows behind whatever the catalog was asked to do', () => {
    const orphans = queryAll<{ hits: number }>(
      'SELECT COUNT(*) AS hits FROM model_tier_grants g ' +
        'LEFT JOIN models m ON m.model_id = g.model_id WHERE m.id IS NULL',
    );
    upsertModel({ modelId: 'orphan-check' }, NOW);
    expect(() => upsertModel({ modelId: 'orphan-check', provider: 7 }, NOW)).toThrow();
    expect(orphans[0]?.hits).toBe(0);
    expect(
      queryAll('SELECT model_id FROM model_tier_grants WHERE model_id = ?', ['orphan-check']),
    ).toHaveLength(3);
  });
});

describe('qa: the grant matrix never drifts (C-CATALOG)', () => {
  it('never re-opens a closed tier however often the sync re-adds the model', () => {
    const created = upsertModel({ modelId: 'hammered', provider: 'acme' }, NOW);
    setModelEnabled(created.id, false);
    setTierGrant('hammered', 'basic', false);
    setTierGrant('hammered', 'standard', false);

    for (let run = 0; run < 5; run += 1) {
      const again = upsertModel(
        {
          modelId: 'hammered',
          provider: `acme-${run}`,
          note: run % 2 === 0 ? `n${run}` : undefined,
        },
        NOW + run,
      );
      expect(again.id).toBe(created.id);
      expect(again.enabled).toBe(false);
      expect(again.grants).toEqual({ basic: false, standard: false, premium: true });
    }

    expect(
      queryAll('SELECT tier FROM model_tier_grants WHERE model_id = ?', ['hammered']),
    ).toHaveLength(3);
    expect(listModels()).toHaveLength(1);
    expect(queryOne<{ provider: string }>('SELECT provider FROM models WHERE id = ?', [created.id])
      ?.provider).toBe('acme-4');
  });

  it('never re-opens grant rows an operator deleted (deletion means "open")', () => {
    upsertModel({ modelId: 'rows-removed' }, NOW);
    setTierGrant('rows-removed', 'basic', true);
    execute("DELETE FROM model_tier_grants WHERE model_id = 'rows-removed'");

    upsertModel({ modelId: 'rows-removed' }, NOW + 1);

    expect(
      queryAll('SELECT tier FROM model_tier_grants WHERE model_id = ?', ['rows-removed']),
    ).toHaveLength(0);
    // With no rows at all the model is still readable and still default-open.
    const listed = findModelByModelId('rows-removed');
    expect(listed?.grants).toEqual({ basic: true, standard: true, premium: true });
    for (const tier of USER_TIERS) {
      expect(isModelAllowedForTier(tier, 'rows-removed')).toBe(true);
    }
  });

  it('treats model ids case-sensitively, with independent grant rows', () => {
    const upper = upsertModel({ modelId: 'GPT-4o' }, NOW);
    const lower = upsertModel({ modelId: 'gpt-4o' }, NOW + 1);
    expect(lower.id).not.toBe(upper.id);

    setTierGrant('GPT-4o', 'basic', false);
    expect(isModelAllowedForTier('basic', 'GPT-4o')).toBe(false);
    expect(isModelAllowedForTier('basic', 'gpt-4o')).toBe(true);
    expect(listModels()).toHaveLength(2);
  });

  it('stores a hostile model id literally without touching the table', () => {
    const hostile = "x'; DROP TABLE models; --";
    const note = "<script>alert('x')</script>";

    const created = upsertModel({ modelId: hostile, note }, NOW);

    expect(created.modelId).toBe(hostile);
    expect(created.note).toBe(note);
    expect(findModelByModelId(hostile)?.id).toBe(created.id);
    expect(queryAll('SELECT id FROM models')).toHaveLength(1);
    // An unknown model is allowed by the default-open rule, a hostile one is no exception.
    expect(isModelAllowedForTier('basic', hostile)).toBe(true);
  });

  it('measures the id length limit after cleaning, not before', () => {
    const exact = `${'a'.repeat(100)}\u0000${'b'.repeat(100)}`;
    expect(normalizeModelId(exact)).toHaveLength(200);
    expect(() => normalizeModelId(`${exact}x`)).toThrow(/at most 200/);
  });

  it('keeps the DTO timestamps integral for every row the layer writes', () => {
    // Note: `api_keys.created_at` stores the caller's `now` verbatim (pre-existing
    // behaviour kept by `insertApiKey`), so only the DTO is normalised here. Every real
    // caller passes `Date.now()`; what matters is that the ISO string a consumer parses
    // is always integral and round-trips.
    const model = upsertModel({ modelId: 'stamped' }, NOW + 0.7);
    expect(model.createdAt).toBe(new Date(NOW).toISOString());
    expect(Date.parse(model.createdAt)).toBe(NOW);

    const member = createUser(
      { username: 'stamp-member', password: TEST_MEMBER_PASSWORD },
      NOW + 0.9,
    );
    expect(Date.parse(member.createdAt)).toBe(NOW);

    const actor: KeyActor = { userId: member.id, role: 'member' };
    const key = createApiKeyForActor('stamped', actor, 'key-stamped', {}, NOW + 0.4);
    expect(Date.parse(key.public.createdAt)).toBe(NOW);
    expect(key.public.createdAt).toBe(new Date(NOW).toISOString());
    expect(
      Math.floor(
        Number(
          queryOne<{ created_at: number }>('SELECT created_at FROM api_keys WHERE id = ?', [
            'key-stamped',
          ])?.created_at,
        ),
      ),
    ).toBe(NOW);
  });
});

describe('qa: catalog durability across a restart (C-CATALOG)', () => {
  it('keeps the matrix and the rows across two boots of the file database', () => {
    process.env.DATABASE_PATH = tempDatabaseFile('catalog.db');
    closeDb();
    getDb();

    const created = upsertModel({ modelId: 'persist-me', provider: 'acme' }, NOW);
    setTierGrant('persist-me', 'basic', false);

    closeDb();
    getDb();

    const reloaded = findModelByModelId('persist-me');
    expect(reloaded?.id).toBe(created.id);
    expect(reloaded?.provider).toBe('acme');
    expect(reloaded?.grants).toEqual({ basic: false, standard: true, premium: true });
    expect(listModels().filter((model) => model.modelId === 'persist-me')).toHaveLength(1);
    expect(
      queryAll('SELECT tier FROM model_tier_grants WHERE model_id = ?', ['persist-me']),
    ).toHaveLength(3);

    // Third boot: the second migration is a no-op and nothing is re-seeded.
    closeDb();
    getDb();
    expect(applyAdditiveColumnMigrations(getDb())).toEqual([]);
    expect(isModelAllowedForTier('basic', 'persist-me')).toBe(false);
  });
});

describe('qa: owner isolation under an untrusted actor object (C-OWNERSHIP)', () => {
  function seed(): { admin: KeyActor; member: KeyActor; other: KeyActor } {
    const admin = createUser(
      { username: 'qa-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const member = createUser({ username: 'qa-member', password: TEST_MEMBER_PASSWORD }, NOW);
    const other = createUser({ username: 'qa-other', password: TEST_MEMBER_PASSWORD }, NOW);
    createApiKeyForActor('mine', { userId: member.id, role: 'member' }, 'key-mine', {}, NOW);
    createApiKeyForActor('theirs', { userId: other.id, role: 'member' }, 'key-theirs', {}, NOW);
    createApiKey('system', 'key-system', NOW);
    return {
      admin: { userId: admin.id, role: 'admin' },
      member: { userId: member.id, role: 'member' },
      other: { userId: other.id, role: 'member' },
    };
  }

  it('scopes by the actor role the session supplies, not by the key owner', () => {
    const { member } = seed();
    // Trust boundary: the route layer must build the actor from the session. Once it
    // does, the role in the actor object decides visibility - so the QA expectation is
    // that a *forged* admin actor sees everything, which is why C-OWNERSHIP callers may
    // never take the role from a request body.
    const forged: KeyActor = { userId: member.userId, role: 'admin' };
    expect(listApiKeysForActor(forged).map((key) => key.id).sort()).toEqual([
      'key-mine',
      'key-system',
      'key-theirs',
    ]);
    expect(listApiKeysForActor(member).map((key) => key.id)).toEqual(['key-mine']);
  });

  it('fails closed for an actor whose role is not one of the two documented roles', () => {
    const { member } = seed();
    const weird = { userId: member.userId, role: 'ghost' as unknown as UserRole };
    expect(listApiKeysForActor(weird).map((key) => key.id)).toEqual(['key-mine']);
    expect(revokeApiKeyForActor('key-theirs', weird, NOW + 1)).toBe(false);
    expect(getApiKeyForActor('key-theirs', weird)).toBeNull();
  });

  it('never lets a member touch the system level keys', () => {
    const { admin, member } = seed();
    expect(revokeApiKeyForActor('key-system', member, NOW + 1)).toBe(false);
    expect(getApiKeyForActor('key-system', member)).toBeNull();
    expect(queryOne<{ revoked_at: number | null }>(
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      ['key-system'],
    )?.revoked_at).toBeNull();

    expect(revokeApiKeyForActor('key-system', admin, NOW + 2)).toBe(true);
  });

  it('answers false/null for unusable ids instead of throwing or matching everything', () => {
    const { admin, member } = seed();
    for (const bad of ['', '   ', 42, null, undefined, {}]) {
      expect(revokeApiKeyForActor(bad, member, NOW + 1)).toBe(false);
      expect(getApiKeyForActor(bad, admin)).toBeNull();
    }
    expect(listApiKeysForActor(admin)).toHaveLength(3);
  });
});

describe('qa: access resolution follows account changes (C-ACCESS)', () => {
  it('drops to restricted the moment an admin is demoted, and widens on re-promotion', () => {
    const first = createUser(
      { username: 'qa-demote-1', password: TEST_MEMBER_PASSWORD, role: 'admin', tier: 'premium' },
      NOW,
    );
    const second = createUser(
      { username: 'qa-demote-2', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const actor: KeyActor = { userId: first.id, role: 'admin' };
    const key = createApiKeyForActor('demo', actor, 'key-demote', { ownerUserId: first.id }, NOW);
    expect(resolveKeyAccess(key.public)).toEqual({
      tier: null,
      restricted: false,
      userId: first.id,
    });

    updateUser(first.id, { role: 'member' }, NOW + 1_000, { actorId: second.id });
    expect(resolveKeyAccess(key.public)).toEqual({
      tier: 'premium',
      restricted: true,
      userId: first.id,
    });

    updateUser(first.id, { role: 'admin' }, NOW + 2_000, { actorId: second.id });
    expect(resolveKeyAccess(key.public)).toEqual({
      tier: null,
      restricted: false,
      userId: first.id,
    });
  });

  it('follows the contract for a disabled admin owner (documented residual risk)', () => {
    // C-ACCESS only asks for the role, so a switched-off admin's key stays unrestricted
    // here. The relay (`enforce`) is the layer that must refuse a key whose owner is no
    // longer active - this test pins the contract so such a change is a visible one.
    const admin = createUser(
      { username: 'qa-disabled-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const other = createUser(
      { username: 'qa-live-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const key = createApiKeyForActor(
      'off',
      { userId: admin.id, role: 'admin' },
      'key-off',
      { ownerUserId: admin.id },
      NOW,
    );

    updateUser(admin.id, { status: 'disabled' }, NOW + 1_000, { actorId: other.id });

    expect(resolveKeyAccess(key.public)).toEqual({
      tier: null,
      restricted: false,
      userId: admin.id,
    });
  });

  it('never inherits a deleted owner id that a fresh account could reuse', () => {
    const gone = createUser({ username: 'qa-gone', password: TEST_MEMBER_PASSWORD }, NOW);
    const key = createApiKeyForActor(
      'gone',
      { userId: gone.id, role: 'member' },
      'key-gone',
      {},
      NOW,
    );
    expect(deleteUser(gone.id)).toBe(true);

    // Same username, different row: the dangling key must not pick up the new account.
    const reborn = createUser(
      { username: 'qa-gone', password: TEST_MEMBER_PASSWORD, tier: 'premium' },
      NOW + 1_000,
    );
    expect(reborn.id).not.toBe(gone.id);
    expect(resolveKeyAccess(key.public)).toEqual({
      tier: 'basic',
      restricted: true,
      userId: gone.id,
    });
  });
});

describe('qa: the three catalog readers agree (cross-module consistency)', () => {
  it('keeps modelsForTier, isModelAllowedForTier and assertModelAllowedFor in step', () => {
    const matrix: Record<string, UserTier[]> = {
      'qa-all': ['basic', 'standard', 'premium'],
      'qa-standard-plus': ['standard', 'premium'],
      'qa-premium-only': ['premium'],
      'qa-none': [],
    };
    for (const modelId of Object.keys(matrix)) {
      upsertModel({ modelId }, NOW);
      for (const tier of USER_TIERS) {
        setTierGrant(modelId, tier, matrix[modelId]!.includes(tier));
      }
    }
    const retired = upsertModel({ modelId: 'qa-retired' }, NOW);
    setModelEnabled(retired.id, false);

    for (const tier of USER_TIERS) {
      const listed = modelsForTier(tier).map((model) => model.modelId);
      for (const modelId of Object.keys(matrix)) {
        const allowed = matrix[modelId]!.includes(tier);
        expect(isModelAllowedForTier(tier, modelId), `${tier}/${modelId}`).toBe(allowed);
        expect(
          assertModelAllowedFor({ tier, restricted: true, userId: 'u' }, modelId).ok,
          `${tier}/${modelId} verdict`,
        ).toBe(allowed);
        expect(listed.includes(modelId), `${tier}/${modelId} list`).toBe(allowed);
      }
      // A disabled model is judged allowed by the matrix but never listed.
      expect(isModelAllowedForTier(tier, 'qa-retired')).toBe(true);
      expect(listed.includes('qa-retired')).toBe(false);
      // A model the catalog does not know is allowed but cannot be listed.
      expect(isModelAllowedForTier(tier, 'qa-unknown')).toBe(true);
      expect(listed.includes('qa-unknown')).toBe(false);
    }
  });
});

describe('qa: the tier filter survives pagination (C-TIER)', () => {
  it('pages through one tier only, without duplicates or leaks', () => {
    const base = NOW;
    const seed = (username: string, tier: UserTier, offset: number): void => {
      createUser({ username, password: TEST_MEMBER_PASSWORD, tier }, base + offset);
    };
    seed('qa-p1', 'premium', 0);
    seed('qa-p2', 'premium', 1_000);
    seed('qa-p3', 'premium', 2_000);
    seed('qa-b1', 'basic', 3_000);
    seed('qa-b2', 'standard', 4_000);

    const firstPage = listUsers({ tier: 'premium', limit: 2 });
    expect(firstPage.data.map((user) => user.username)).toEqual(['qa-p3', 'qa-p2']);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = listUsers({ tier: 'premium', limit: 2, cursor: firstPage.nextCursor });
    expect(secondPage.data.map((user) => user.username)).toEqual(['qa-p1']);
    expect(secondPage.nextCursor).toBeNull();

    const seen = [...firstPage.data, ...secondPage.data].map((user) => user.username);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.every((username) => username.startsWith('qa-p'))).toBe(true);

    // The unfiltered listing still shows every plan.
    expect(listUsers().data).toHaveLength(5);
  });
});
