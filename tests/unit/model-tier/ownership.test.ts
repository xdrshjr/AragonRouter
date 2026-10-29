import { beforeEach, describe, expect, it } from 'vitest';
import {
  ApiKeyValidationError,
  createApiKey,
  createApiKeyForActor,
  getApiKey,
  getApiKeyForActor,
  listApiKeys,
  listApiKeysForActor,
  normalizeKeyName,
  revokeApiKey,
  revokeApiKeyForActor,
  type KeyActor,
} from '@/lib/apikeys';
import { execute, queryAll, queryOne } from '@/lib/db';
import { createUser, deleteUser, getUserById } from '@/lib/users';
import { TEST_MEMBER_PASSWORD, prepareTestEnv } from '../test-helpers';

/**
 * C-OWNERSHIP: who owns a key and who may see it.
 *
 * The central requirement is isolation: a member sees exactly its own keys, and a
 * foreign key must be indistinguishable from a missing one (no existence oracle).
 * The legacy exports stay in place because the pre-ownership admin routes use them.
 */

const NOW = 1_700_000_000_000;

interface Fixture {
  admin: KeyActor;
  member: KeyActor;
  other: KeyActor;
}

function seedActors(): Fixture {
  const admin = createUser(
    { username: 'owner-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
    NOW,
  );
  const member = createUser({ username: 'owner-member', password: TEST_MEMBER_PASSWORD }, NOW);
  const other = createUser({ username: 'other-member', password: TEST_MEMBER_PASSWORD }, NOW);
  return {
    admin: { userId: admin.id, role: 'admin' },
    member: { userId: member.id, role: 'member' },
    other: { userId: other.id, role: 'member' },
  };
}

function ownerColumnOf(id: string): string | null {
  const row = queryOne<{ owner_user_id: string | null }>(
    'SELECT owner_user_id FROM api_keys WHERE id = ?',
    [id],
  );
  return row?.owner_user_id ?? null;
}

beforeEach(() => {
  prepareTestEnv();
});

describe('ownership: creation scoping', () => {
  it('forces a member key to be owned by the caller', () => {
    const { member } = seedActors();
    const created = createApiKeyForActor('my-key', member, 'key-member', {}, NOW);

    expect(created.public.ownerUserId).toBe(member.userId);
    expect(created.public.ownerUsername).toBe('owner-member');
    expect(ownerColumnOf('key-member')).toBe(member.userId);
  });

  it('ignores a foreign owner id supplied by a member instead of trusting it', () => {
    const { member, other } = seedActors();
    const created = createApiKeyForActor('sneaky', member, 'key-sneaky', {
      ownerUserId: other.userId,
    });

    expect(created.public.ownerUserId).toBe(member.userId);
    expect(ownerColumnOf('key-sneaky')).toBe(member.userId);
  });

  it('creates a system level key for an admin when no owner is given', () => {
    const { admin } = seedActors();
    const created = createApiKeyForActor('system', admin, 'key-system', {}, NOW);
    expect(created.public.ownerUserId).toBeNull();
    expect(created.public.ownerUsername).toBeNull();
    expect(ownerColumnOf('key-system')).toBeNull();
  });

  it('lets an admin create a key for another account, or explicitly for the system', () => {
    const { admin, member } = seedActors();
    const owned = createApiKeyForActor('for-member', admin, 'key-for-member', {
      ownerUserId: member.userId,
    });
    expect(owned.public.ownerUserId).toBe(member.userId);
    expect(owned.public.ownerUsername).toBe('owner-member');

    const system = createApiKeyForActor('explicit-system', admin, 'key-explicit', {
      ownerUserId: null,
    });
    expect(system.public.ownerUserId).toBeNull();
  });

  it('rejects a blank owner option and never writes the key', () => {
    const { admin } = seedActors();
    expect(() =>
      createApiKeyForActor('bad', admin, 'key-bad', { ownerUserId: '   ' }),
    ).toThrow(ApiKeyValidationError);
    expect(getApiKey('key-bad')).toBeNull();
  });

  it('rejects an owner id no account holds and never writes the key', () => {
    // Regression: `api_keys.owner_user_id` has no foreign key, so a typo used to be
    // persisted as a permanent orphan (owner id present, ownerUsername null). Access
    // resolution fails such a key closed to basic, so this is hygiene - but the row
    // must not exist at all.
    const { admin, member } = seedActors();
    const attempt = () =>
      createApiKeyForActor('ghost', admin, 'key-ghost', { ownerUserId: 'no-such-user' });
    expect(attempt).toThrow(ApiKeyValidationError);
    expect(attempt).toThrow(/does not exist/);
    expect(getApiKey('key-ghost')).toBeNull();
    expect(queryAll('SELECT id FROM api_keys WHERE id = ?', ['key-ghost'])).toEqual([]);

    // A deleted account is gone as well: the id may not be reused for a fresh key.
    expect(deleteUser(member.userId)).toBe(true);
    expect(() =>
      createApiKeyForActor('after-delete', admin, 'key-after-delete', {
        ownerUserId: member.userId,
      }),
    ).toThrow(ApiKeyValidationError);
    expect(getApiKey('key-after-delete')).toBeNull();
  });

  it('still validates the key name through the scoped entry point', () => {
    const { member } = seedActors();
    expect(() => createApiKeyForActor('', member, 'key-empty')).toThrow(ApiKeyValidationError);
    expect(() => createApiKeyForActor(42, member, 'key-nan')).toThrow(ApiKeyValidationError);
    expect(() => createApiKeyForActor('x'.repeat(80), member, 'key-long')).toThrow(
      /at most 64/,
    );
    expect(listApiKeys()).toEqual([]);
  });

  it('refuses to work without a usable actor identity', () => {
    expect(() => listApiKeysForActor({ userId: '', role: 'member' })).toThrow(
      ApiKeyValidationError,
    );
    expect(() => listApiKeysForActor(undefined as unknown as KeyActor)).toThrow(
      ApiKeyValidationError,
    );
  });
});

describe('ownership: visibility', () => {
  it('lists only its own keys for a member, and every key for an admin', () => {
    const { admin, member, other } = seedActors();
    createApiKeyForActor('m-1', member, 'key-m1', {}, NOW);
    createApiKeyForActor('m-2', member, 'key-m2', {}, NOW + 1_000);
    createApiKeyForActor('o-1', other, 'key-o1', {}, NOW + 2_000);
    createApiKeyForActor('system', admin, 'key-sys', {}, NOW + 3_000);
    createApiKeyForActor('a-own', admin, 'key-admin', { ownerUserId: admin.userId }, NOW + 4_000);

    const mine = listApiKeysForActor(member);
    expect(mine.map((key) => key.id)).toEqual(['key-m2', 'key-m1']);
    expect(mine.every((key) => key.ownerUserId === member.userId)).toBe(true);

    const others = listApiKeysForActor(other);
    expect(others.map((key) => key.id)).toEqual(['key-o1']);

    const everything = listApiKeysForActor(admin);
    expect(everything.map((key) => key.id)).toEqual([
      'key-admin',
      'key-sys',
      'key-o1',
      'key-m2',
      'key-m1',
    ]);
    expect(everything.find((key) => key.id === 'key-sys')?.ownerUserId).toBeNull();
  });

  it('never shows a member its own revoked keys twice or another member key', () => {
    const { member, other } = seedActors();
    createApiKeyForActor('mine', member, 'key-mine', {}, NOW);
    createApiKeyForActor('theirs', other, 'key-theirs', {}, NOW);
    expect(revokeApiKeyForActor('key-mine', member, NOW + 10)).toBe(true);

    const mine = listApiKeysForActor(member);
    expect(mine.map((key) => key.id)).toEqual(['key-mine']);
    expect(mine[0]?.revokedAt).toBe(new Date(NOW + 10).toISOString());
    expect(listApiKeysForActor(member).some((key) => key.id === 'key-theirs')).toBe(false);
  });

  it('keeps an orphaned owner id but drops the username when the account is gone', () => {
    const { member } = seedActors();
    createApiKeyForActor('orphan', member, 'key-orphan', {}, NOW);
    expect(deleteUser(member.userId)).toBe(true);
    expect(getUserById(member.userId)).toBeNull();

    const key = getApiKey('key-orphan');
    expect(key?.ownerUserId).toBe(member.userId);
    expect(key?.ownerUsername).toBeNull();
  });
});

describe('ownership: existence is not leaked', () => {
  it('returns null for a foreign key and for a missing one, identically', () => {
    const { admin, member, other } = seedActors();
    createApiKeyForActor('theirs', other, 'key-theirs', {}, NOW);

    expect(getApiKeyForActor('key-theirs', member)).toBeNull();
    expect(getApiKeyForActor('does-not-exist', member)).toBeNull();
    expect(getApiKeyForActor('', member)).toBeNull();
    expect(getApiKeyForActor(undefined, member)).toBeNull();

    expect(getApiKeyForActor('key-theirs', other)?.id).toBe('key-theirs');
    expect(getApiKeyForActor('key-theirs', admin)?.id).toBe('key-theirs');
  });

  it('returns false when a member revokes a key it does not own', () => {
    const { admin, member, other } = seedActors();
    createApiKeyForActor('theirs', other, 'key-theirs', {}, NOW);

    expect(revokeApiKeyForActor('key-theirs', member, NOW + 5)).toBe(false);
    expect(getApiKey('key-theirs')?.revokedAt).toBeNull();
    expect(revokeApiKeyForActor('missing', member, NOW + 5)).toBe(false);
    expect(revokeApiKeyForActor('key-theirs', admin, NOW + 6)).toBe(true);
  });

  it('revokes its own key idempotently and keeps the first timestamp', () => {
    const { member } = seedActors();
    createApiKeyForActor('mine', member, 'key-mine', {}, NOW);
    expect(revokeApiKeyForActor('key-mine', member, NOW + 10)).toBe(true);
    expect(revokeApiKeyForActor('key-mine', member, NOW + 20)).toBe(true);
    expect(getApiKey('key-mine')?.revokedAt).toBe(new Date(NOW + 10).toISOString());
  });
});

describe('ownership: backwards compatibility', () => {
  it('creates a system level key through the legacy export', () => {
    const created = createApiKey('legacy', 'key-legacy', NOW);
    expect(created.public.ownerUserId).toBeNull();
    expect(created.public.ownerUsername).toBeNull();
    expect(normalizeKeyName(' legacy ')).toBe('legacy');
  });

  it('keeps listApiKeys, getApiKey and revokeApiKey behaviour unchanged', () => {
    createApiKey('one', 'key-1', NOW);
    createApiKey('two', 'key-2', NOW + 1_000);
    expect(listApiKeys().map((key) => key.id)).toEqual(['key-2', 'key-1']);
    expect(getApiKey('key-1')?.name).toBe('one');
    expect(revokeApiKey('key-1', NOW + 2_000)).toBe(true);
    expect(revokeApiKey('key-1', NOW + 3_000)).toBe(true);
    expect(getApiKey('key-1')?.revokedAt).toBe(new Date(NOW + 2_000).toISOString());
    expect(revokeApiKey('nope')).toBe(false);
  });

  it('treats keys created before the migration as system level (owner NULL)', () => {
    // Simulates a row written by the previous release: no owner column value.
    execute(
      `INSERT INTO api_keys (id, name, key_prefix, key_hash, created_at, last_used_at, revoked_at)
       VALUES ('legacy-row', 'pre-migration', 'ar-0000000000', 'digest', ?, NULL, NULL)`,
      [NOW],
    );
    const legacy = getApiKey('legacy-row');
    expect(legacy?.ownerUserId).toBeNull();
    expect(legacy?.ownerUsername).toBeNull();

    const { admin } = seedActors();
    // An admin still sees it; no member does, because it belongs to nobody.
    expect(listApiKeysForActor(admin).map((key) => key.id)).toContain('legacy-row');
  });

  it('records the owner for every key the scoped surface creates', () => {
    const { admin, member } = seedActors();
    createApiKeyForActor('m', member, 'key-m', {});
    createApiKeyForActor('a', admin, 'key-a', {});

    const rows = queryAll<{ id: string; owner_user_id: string | null }>(
      'SELECT id, owner_user_id FROM api_keys ORDER BY id',
    );
    expect(rows).toEqual([
      { id: 'key-a', owner_user_id: null },
      { id: 'key-m', owner_user_id: member.userId },
    ]);
  });
});
