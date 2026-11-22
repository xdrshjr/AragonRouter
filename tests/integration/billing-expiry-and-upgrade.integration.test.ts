import { beforeAll, describe, expect, it } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { authorizePlanUsage } from '@/lib/billing/entitlement';
import { DAY_MS } from '@/lib/billing/pricing';
import { settleOrder } from '@/lib/billing/settle';
import { getSubscription, resolveEntitlement } from '@/lib/billing/subscriptions';
import { resetDbForTests } from '@/lib/db';
import { createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { getUserById } from '@/lib/users';
import { createMemberUser, prepareTestEnv } from '../unit/test-helpers';

/**
 * AC-7 / AC-10 with an injected clock: the upgrade credit equals the hand calculation, and an
 * ended period is dropped by the first read (no maintenance beat is running here).
 */

const T0 = Date.UTC(2026, 3, 10, 8, 0, 0);
let user: { id: string; username: string; role: string };
let keyId = '';

const gate = (at: number) =>
  authorizePlanUsage(
    new Request('http://x.test/api/v1/messages'),
    { id: keyId, ownerUserId: user.id },
    'm',
    at,
  );

beforeAll(() => {
  prepareTestEnv();
  resetDbForTests();
  const created = createMemberUser('clock-user');
  user = { id: created.id, username: created.username, role: created.role };
  keyId = createApiKeyForActor('k', { userId: user.id, role: 'member' }, newId()).public.id;
});

describe('upgrade credit and expiry with an injected clock', () => {
  it('prices an upgrade after 10 of 30 days exactly like the hand calculation', async () => {
    const first = (
      await createOrder({ user, planId: 'advanced', periods: 1, clientIp: '1.1.1.1' }, T0)
    ).order;
    settleOrder(first.id, { source: 'mock', actor: 'u' }, T0);
    expect(getSubscription(user.id)).toMatchObject({
      planId: 'advanced',
      periodEnd: T0 + 30 * DAY_MS,
    });

    const later = T0 + 10 * DAY_MS;
    // credit = floor(20 * 20 / 30) = 13 cents; payable = 50 - 13 = 37 cents
    const upgrade = (
      await createOrder({ user, planId: 'enterprise', periods: 1, clientIp: '1.1.1.1' }, later)
    ).order;
    expect(upgrade).toMatchObject({ action: 'upgrade', creditCents: 13, amountCents: 37 });
    settleOrder(upgrade.id, { source: 'mock', actor: 'u' }, later);
    expect(getSubscription(user.id)).toMatchObject({
      planId: 'enterprise',
      periodStart: later,
      periodEnd: later + 30 * DAY_MS,
    });
    expect(getUserById(user.id)?.tier).toBe('premium');
  });

  it('forbids a downgrade inside the paid period', async () => {
    await expect(
      createOrder({ user, planId: 'basic', periods: 1, clientIp: '1.1.1.1' }, T0 + 11 * DAY_MS),
    ).rejects.toMatchObject({ code: 'downgrade_not_allowed', status: 409 });
  });

  it('drops the plan on the first read after the period ends and the gate follows at once', () => {
    const end = getSubscription(user.id)?.periodEnd as number;
    expect(resolveEntitlement(user.id, end - 1).plan.id).toBe('enterprise');
    expect(gate(end - 1).ok).toBe(true);
    const after = end + 1000;
    const entitlement = resolveEntitlement(user.id, after);
    expect(entitlement.plan.id).toBe('free');
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
    expect(gate(after).ok).toBe(true);
  });
});
