import { beforeEach, describe, expect, it } from 'vitest';
import {
  createApiKeyForActor,
  findActiveApiKeyRecord,
  revokeApiKeyForActor,
  type KeyActor,
} from '@/lib/apikeys';
import {
  assertModelAllowedFor,
  isModelAllowedForTier,
  resolveKeyAccess,
  setTierGrant,
  upsertModel,
  type KeyAccess,
} from '@/lib/model-catalog';
import { createUser, deleteUser, updateUser } from '@/lib/users';
import type { UserTier } from '@/lib/types';
import { TEST_MEMBER_PASSWORD, prepareTestEnv } from '../test-helpers';

/**
 * C-ACCESS: from a stored API key to "may this request use this model?".
 *
 * The four documented resolutions are covered, plus the cases that are easy to get
 * wrong in a way that silently disables the whole feature:
 *  - a key with **no owner** is system level and unrestricted;
 *  - a key whose owner was **deleted** must fail closed to `basic`;
 *  - an admin key is unrestricted even when the catalog closes the model for its
 *    nominal tier.
 */

const NOW = 1_700_000_000_000;

interface Actors {
  admin: KeyActor;
  member: KeyActor;
  premiumMember: KeyActor;
}

function seedActors(): Actors {
  const admin = createUser(
    { username: 'access-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
    NOW,
  );
  const member = createUser({ username: 'access-member', password: TEST_MEMBER_PASSWORD }, NOW);
  const premium = createUser(
    { username: 'access-premium', password: TEST_MEMBER_PASSWORD, tier: 'premium' },
    NOW,
  );
  return {
    admin: { userId: admin.id, role: 'admin' },
    member: { userId: member.id, role: 'member' },
    premiumMember: { userId: premium.id, role: 'member' },
  };
}


beforeEach(() => {
  prepareTestEnv();
});

describe('access: resolveKeyAccess', () => {
  it('treats a missing or null owner as a system level key', () => {
    expect(resolveKeyAccess({ id: 'k-1' })).toEqual({
      tier: null,
      restricted: false,
      userId: null,
    });
    expect(resolveKeyAccess({ id: 'k-2', ownerUserId: null })).toEqual({
      tier: null,
      restricted: false,
      userId: null,
    });
  });

  it('treats a key owned by an admin as unrestricted', () => {
    const { admin } = seedActors();
    const created = createApiKeyForActor('admin-key', admin, 'key-admin', {
      ownerUserId: admin.userId,
    });
    expect(created.public.ownerUserId).toBe(admin.userId);
    expect(resolveKeyAccess(created.public)).toEqual({
      tier: null,
      restricted: false,
      userId: admin.userId,
    });
  });

  it('restricts a member key to the tier of its owner', () => {
    const { member, premiumMember } = seedActors();
    const basicKey = createApiKeyForActor('basic-key', member, 'key-basic', {}, NOW);
    const premiumKey = createApiKeyForActor('premium-key', premiumMember, 'key-premium', {}, NOW);

    expect(resolveKeyAccess(basicKey.public)).toEqual({
      tier: 'basic',
      restricted: true,
      userId: member.userId,
    });
    expect(resolveKeyAccess(premiumKey.public)).toEqual({
      tier: 'premium',
      restricted: true,
      userId: premiumMember.userId,
    });
  });

  it('follows a tier change immediately', () => {
    const { member } = seedActors();
    const created = createApiKeyForActor('mine', member, 'key-mine', {}, NOW);
    updateUser(member.userId, { tier: 'standard' }, NOW + 1_000);
    expect(resolveKeyAccess(created.public)).toEqual({
      tier: 'standard',
      restricted: true,
      userId: member.userId,
    });
  });

  it('fails closed to basic when the owning account was deleted', () => {
    const { member } = seedActors();
    const created = createApiKeyForActor('orphan', member, 'key-orphan', {}, NOW);
    expect(deleteUser(member.userId)).toBe(true);

    expect(resolveKeyAccess(created.public)).toEqual({
      tier: 'basic',
      restricted: true,
      userId: member.userId,
    });
  });

  it('fails closed when the key claims an owner id that never existed', () => {
    expect(resolveKeyAccess({ id: 'ghost', ownerUserId: 'no-such-user' })).toEqual({
      tier: 'basic',
      restricted: true,
      userId: 'no-such-user',
    });
  });

  it('fails closed when the owner id is present but is not a usable account id', () => {
    // Regression: a non-string or blank `ownerUserId` used to be folded into "no
    // owner", i.e. a *system level* credential. A caller that builds the object from
    // JSON or a query string would then have silently granted an unlimited key.
    for (const bad of [42, 0, '', '   ', {}, [], true]) {
      const access = resolveKeyAccess({ id: 'k-malformed', ownerUserId: bad as unknown as string });
      expect(access.restricted, `ownerUserId=${JSON.stringify(bad)}`).toBe(true);
      expect(access.tier).toBe('basic');
      expect(access.userId).toBeNull();
    }
  });

  it('trims a padded owner id instead of treating it as an unknown account', () => {
    const { member } = seedActors();
    expect(resolveKeyAccess({ id: 'k-padded', ownerUserId: `  ${member.userId}  ` })).toEqual({
      tier: 'basic',
      restricted: true,
      userId: member.userId,
    });
  });

  it('fails closed for a non-object credential instead of granting system access', () => {
    for (const bad of [null, undefined, 'ar-key', 42]) {
      const access = resolveKeyAccess(bad as unknown as { id: string });
      expect(access.restricted).toBe(true);
      expect(access.tier).toBe('basic');
    }
  });

  it('keeps a disabled member restricted, never system level', () => {
    const { member } = seedActors();
    const created = createApiKeyForActor('disabled-owner', member, 'key-disabled-owner', {}, NOW);
    updateUser(member.userId, { status: 'disabled' }, NOW + 1_000);
    const access = resolveKeyAccess(created.public);
    expect(access).toEqual({ tier: 'basic', restricted: true, userId: member.userId });
  });

  it('resolves an unowned key created by the legacy admin export as system level', () => {
    const record = { id: 'legacy', ownerUserId: undefined };
    expect(resolveKeyAccess(record).restricted).toBe(false);
  });
});

describe('access: assertModelAllowedFor', () => {
  const restricted: KeyAccess = { tier: 'basic', restricted: true, userId: 'u-1' };
  const unrestricted: KeyAccess = { tier: null, restricted: false, userId: null };

  function deny(modelId: string, tier: UserTier): void {
    upsertModel({ modelId }, NOW);
    for (const other of ['basic', 'standard', 'premium'] as UserTier[]) {
      setTierGrant(modelId, other, true);
    }
    setTierGrant(modelId, tier, false);
  }

  it('always allows unrestricted access, even for a model closed to every tier', () => {
    deny('gated', 'basic');
    setTierGrant('gated', 'standard', false);
    setTierGrant('gated', 'premium', false);
    expect(assertModelAllowedFor(unrestricted, 'gated')).toEqual({ ok: true });
    expect(isModelAllowedForTier('basic', 'gated')).toBe(false);
  });

  it('allows any model the catalog does not know (default open)', () => {
    expect(assertModelAllowedFor(restricted, 'brand-new-model')).toEqual({ ok: true });
  });

  it('allows a request without a usable model name', () => {
    deny('gated', 'basic');
    for (const value of [undefined, null, '', '   ', 42, {}]) {
      expect(assertModelAllowedFor(restricted, value)).toEqual({ ok: true });
    }
  });

  it('denies a restricted tier only on an explicit grant of 0, with a stable reason', () => {
    deny('gated', 'basic');
    const verdict = assertModelAllowedFor(restricted, 'gated');
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('unreachable');
    expect(verdict.reason).toContain('gated');
    expect(verdict.reason).toContain('basic');
    // The same model stays available to the tiers that were not switched off.
    expect(
      assertModelAllowedFor({ tier: 'premium', restricted: true, userId: 'u-2' }, 'gated'),
    ).toEqual({ ok: true });
  });

  it('trims the model name before judging it', () => {
    deny('gated', 'basic');
    expect(assertModelAllowedFor(restricted, '  gated  ').ok).toBe(false);
  });

  it('falls back to the basic tier when a restricted access carries no tier', () => {
    deny('gated', 'basic');
    const malformed = { tier: null, restricted: true, userId: 'u-3' } as KeyAccess;
    expect(assertModelAllowedFor(malformed, 'gated').ok).toBe(false);
    expect(assertModelAllowedFor(malformed, 'open-model')).toEqual({ ok: true });
  });

  it('fails closed when the access object carries no restricted flag', () => {
    denyForEveryone('gated-flag');

    // Regression: the guard used to be `access.restricted !== true`, so a scope object
    // that lost the field (`{}`, or one built for another call site) bypassed the whole
    // matrix. Only an explicit `restricted: false` may grant unrestricted use.
    for (const malformed of [
      {},
      { tier: 'premium' },
      { tier: null },
      { restricted: 'false' },
      { restricted: 0 },
      { restricted: null },
    ]) {
      const verdict = assertModelAllowedFor(malformed as unknown as KeyAccess, 'gated-flag');
      expect(verdict.ok, JSON.stringify(malformed)).toBe(false);
    }

    // Nothing at all is judged the same way: fail closed.
    for (const missing of [null, undefined, 'restricted', 42]) {
      expect(assertModelAllowedFor(missing as unknown as KeyAccess, 'gated-flag').ok).toBe(false);
    }

    // The documented "not tier limited" value keeps working...
    expect(assertModelAllowedFor(unrestricted, 'gated-flag')).toEqual({ ok: true });
    // ...and a request without a usable model name is still nothing to judge.
    for (const value of [undefined, null, '', '   ', 42, {}]) {
      expect(assertModelAllowedFor({} as KeyAccess, value)).toEqual({ ok: true });
    }
  });
});

describe('access: end to end with stored credentials', () => {
  it('separates a member key from an admin key on the same denied model', () => {
    const { admin, member } = seedActors();
    denyForEveryone('premium-model');

    const memberKey = createApiKeyForActor('m', member, 'key-m', {}, NOW);
    const adminKey = createApiKeyForActor('a', admin, 'key-a', {}, NOW);
    const systemKey = createApiKeyForActor('s', admin, 'key-s', { ownerUserId: null }, NOW);

    expect(assertModelAllowedFor(resolveKeyAccess(memberKey.public), 'premium-model').ok).toBe(
      false,
    );
    expect(assertModelAllowedFor(resolveKeyAccess(adminKey.public), 'premium-model')).toEqual({
      ok: true,
    });
    expect(assertModelAllowedFor(resolveKeyAccess(systemKey.public), 'premium-model')).toEqual({
      ok: true,
    });
  });

  it('resolves the owner from the authenticated record a relay receives', () => {
    const { premiumMember } = seedActors();
    const created = createApiKeyForActor('p', premiumMember, 'key-p', {}, NOW);
    const record = findActiveApiKeyRecord(created.key);

    expect(record).toEqual({
      id: 'key-p',
      name: 'p',
      ownerUserId: premiumMember.userId,
    });
    expect(resolveKeyAccess(record!)).toEqual({
      tier: 'premium',
      restricted: true,
      userId: premiumMember.userId,
    });
  });

  it('reports a revoked key as absent so no access is granted from it', () => {
    const { member } = seedActors();
    const created = createApiKeyForActor('r', member, 'key-r', {}, NOW);
    // Revocation is the authentication layer's job; the record lookup must be blind to
    // it, which is exactly why it returns null here.
    expect(revokeApiKeyForActor('key-r', member, NOW + 1)).toBe(true);
    expect(findActiveApiKeyRecord(created.key)).toBeNull();
  });
});

function denyForEveryone(modelId: string): void {
  upsertModel({ modelId }, NOW);
  for (const tier of ['basic', 'standard', 'premium'] as UserTier[]) {
    setTierGrant(modelId, tier, false);
  }
}
