import { beforeEach, describe, expect, it } from 'vitest';
import {
  UserValidationError,
  createUser,
  findUserByUsername,
  getUserById,
  listUsers,
  updateUser,
} from '@/lib/users';
import { DEFAULT_USER_TIER, USER_TIERS } from '@/lib/types';
import { TEST_MEMBER_PASSWORD, prepareTestEnv } from '../test-helpers';

/**
 * C-TIER: the tier field of the user store.
 *
 * The matrix, the ownership scope and the access resolution live in the sibling
 * suites; this one pins the *account* side of the contract: the default, the
 * optional create/update patch, the list filter and the 400 (`UserValidationError`)
 * every consumer maps to a bad request. An unknown plan name must never silently
 * produce an empty page or an account nobody can place in the grant matrix.
 */

const NOW = 1_700_000_000_000;

beforeEach(() => {
  prepareTestEnv();
});

function createTierUser(username: string, tier?: string) {
  return createUser(
    { username, password: TEST_MEMBER_PASSWORD, tier },
    NOW,
  );
}

describe('users: tier on creation (C-TIER)', () => {
  it('defaults every new account to basic', () => {
    const user = createUser({ username: 'tier-default', password: TEST_MEMBER_PASSWORD }, NOW);
    expect(user.tier).toBe('basic');
    expect(user.tier).toBe(DEFAULT_USER_TIER);
    expect(getUserById(user.id)?.tier).toBe('basic');
  });

  it('accepts every documented tier explicitly', () => {
    for (const tier of USER_TIERS) {
      const user = createTierUser(`tier-explicit-${tier}`, tier);
      expect(user.tier).toBe(tier);
      expect(getUserById(user.id)?.tier).toBe(tier);
    }
  });

  it('rejects an unknown tier without writing the account', () => {
    for (const bad of ['platinum', 'BASIC', '', 42, {}]) {
      expect(() => createTierUser('tier-invalid', bad as unknown as string)).toThrow(
        UserValidationError,
      );
      expect(findUserByUsername('tier-invalid')).toBeNull();
    }
  });
});

describe('users: tier on update (C-TIER)', () => {
  it('changes the tier and keeps the rest of the account intact', () => {
    const user = createTierUser('tier-promote', 'premium');
    const updated = updateUser(user.id, { tier: 'standard' }, NOW + 1_000);

    expect(updated.id).toBe(user.id);
    expect(updated.tier).toBe('standard');
    expect(updated.createdAt).toBe(user.createdAt);
    expect(updated.updatedAt).toBe(new Date(NOW + 1_000).toISOString());
    expect(updated.role).toBe('member');
    expect(updated.status).toBe('active');
    expect(getUserById(user.id)?.tier).toBe('standard');
  });

  it('leaves the tier alone when the patch omits it', () => {
    const user = createTierUser('tier-untouched', 'premium');
    const updated = updateUser(user.id, { displayName: 'Renamed' }, NOW + 1_000);

    expect(updated.displayName).toBe('Renamed');
    expect(updated.tier).toBe('premium');
  });

  it('rejects an invalid tier and keeps the stored one', () => {
    const user = createTierUser('tier-guarded', 'standard');
    for (const bad of ['platinum', 'BASIC', '', 42, {}]) {
      expect(() => updateUser(user.id, { tier: bad }, NOW + 1_000)).toThrow(UserValidationError);
    }
    expect(getUserById(user.id)?.tier).toBe('standard');
  });
});

describe('users: listUsers tier filter (C-TIER)', () => {
  function seedOnePerTier(): void {
    createTierUser('list-basic', 'basic');
    createTierUser('list-standard', 'standard');
    createTierUser('list-premium', 'premium');
    createUser(
      {
        username: 'list-premium-admin',
        password: TEST_MEMBER_PASSWORD,
        role: 'admin',
        tier: 'premium',
      },
      NOW,
    );
  }

  it('returns only the accounts on the requested tier', () => {
    seedOnePerTier();

    expect(listUsers({ tier: 'standard' }).data.map((user) => user.username)).toEqual([
      'list-standard',
    ]);
    expect(
      listUsers({ tier: 'premium' })
        .data.map((user) => user.username)
        .sort(),
    ).toEqual(['list-premium', 'list-premium-admin']);
    expect(listUsers({ tier: 'basic' }).data.every((user) => user.tier === 'basic')).toBe(true);
  });

  it('treats an empty or null tier as "no filter"', () => {
    seedOnePerTier();

    for (const tier of ['', null]) {
      const usernames = listUsers({ tier }).data.map((user) => user.username);
      expect(usernames).toHaveLength(4);
      expect(usernames).toEqual(expect.arrayContaining(['list-basic', 'list-standard']));
    }
  });

  it('combines the tier filter with the role filter', () => {
    seedOnePerTier();

    expect(listUsers({ tier: 'premium', role: 'admin' }).data.map((user) => user.username)).toEqual(
      ['list-premium-admin'],
    );
  });

  it('rejects an unknown tier instead of answering an empty page', () => {
    seedOnePerTier();

    for (const tier of ['platinum', 'PREMIUM', 'basic ']) {
      expect(() => listUsers({ tier })).toThrow(UserValidationError);
    }
  });
});
