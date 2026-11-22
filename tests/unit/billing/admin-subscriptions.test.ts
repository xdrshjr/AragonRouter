import { beforeEach, describe, expect, it } from 'vitest';

import { markRefunded } from '@/lib/billing/orders';
import { DAY_MS } from '@/lib/billing/pricing';
import { getSubscription } from '@/lib/billing/subscriptions';
import {
  grantSubscription,
  listSubscriptions,
  revokeSubscription,
  updateSubscription,
  getAdminSubscriptionRow,
} from '@/lib/billing/subscription-admin';
import { getUsage } from '@/lib/billing/usage';
import { execute, queryAll } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { buyMock, member, setupBilling } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});

const future = (days: number) => Date.now() + days * DAY_MS;

describe('grant', () => {
  it('creates an admin-sourced subscription with no price, projects the tier and audits it', () => {
    const user = member();
    const row = grantSubscription(
      { userId: user.id, planId: 'advanced', periodEnd: future(10), note: 'trial' },
      adminId,
    );
    expect(row).toMatchObject({ planId: 'advanced', status: 'active', source: 'admin' });
    expect(getSubscription(user.id)).toMatchObject({ pricePaidCents: 0, note: 'trial' });
    expect(getUserById(user.id)?.tier).toBe('premium');
    expect(queryAll("SELECT actor FROM subscription_events WHERE kind = 'admin_grant'")).toEqual([
      { actor: `admin:${adminId}` },
    ]);
  });

  it('supports a permanent grant (null end)', () => {
    const user = member();
    expect(
      grantSubscription({ userId: user.id, planId: 'basic', periodEnd: null }, adminId).periodEnd,
    ).toBeNull();
  });

  it.each([
    [{ planId: 'free', periodEnd: null }, 'invalid_plan'],
    [{ planId: 'gold', periodEnd: null }, 'invalid_plan'],
    [{ planId: 'basic', periodEnd: 1000 }, 'invalid_request'],
  ])('rejects %j', (input, code) => {
    const user = member();
    expect(() => grantSubscription({ userId: user.id, ...input }, adminId)).toThrow(
      expect.objectContaining({ code, status: 400 }),
    );
  });

  it('answers 409 for a duplicate and for an administrator target, 404 for an unknown user', () => {
    const user = member();
    grantSubscription({ userId: user.id, planId: 'basic', periodEnd: null }, adminId);
    expect(() =>
      grantSubscription({ userId: user.id, planId: 'basic', periodEnd: null }, adminId),
    ).toThrow(expect.objectContaining({ code: 'subscription_exists', status: 409 }));
    expect(() =>
      grantSubscription({ userId: adminId, planId: 'basic', periodEnd: null }, adminId),
    ).toThrow(expect.objectContaining({ code: 'admin_not_billable', status: 409 }));
    expect(() =>
      grantSubscription({ userId: 'nope', planId: 'basic', periodEnd: null }, adminId),
    ).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe('update', () => {
  it('switches plan (new period, no credit), extends, sets an end, and resets usage', () => {
    const user = member();
    grantSubscription({ userId: user.id, planId: 'basic', periodEnd: future(5) }, adminId);
    const before = getSubscription(user.id)!;
    const extended = updateSubscription(user.id, { extendDays: 10 }, adminId);
    expect(extended.periodEnd).toBe((before.periodEnd as number) + 10 * DAY_MS);
    expect(getSubscription(user.id)?.periodStart).toBe(before.periodStart);

    const switched = updateSubscription(user.id, { planId: 'enterprise' }, adminId);
    expect(switched.planId).toBe('enterprise');
    expect(getSubscription(user.id)).toMatchObject({ pricePaidCents: 0, source: 'admin' });
    expect(getSubscription(user.id)!.periodStart).toBeGreaterThanOrEqual(before.periodStart);

    execute(
      'INSERT INTO plan_usage (user_id, window_start, requests, input_tokens, output_tokens, updated_at) VALUES (?, ?, 5, 9, 9, 0)',
      [user.id, getSubscription(user.id)!.periodStart],
    );
    updateSubscription(user.id, { resetUsage: true }, adminId);
    expect(getUsage(user.id, getSubscription(user.id)!.periodStart).requests).toBe(0);

    expect(updateSubscription(user.id, { periodEnd: null }, adminId).periodEnd).toBeNull();
    expect(updateSubscription(user.id, { periodEnd: future(3) }, adminId).periodEnd).not.toBeNull();
  });

  it('rejects mutually exclusive fields, past ends, extending a permanent grant, and the free plan', () => {
    const user = member();
    grantSubscription({ userId: user.id, planId: 'basic', periodEnd: future(5) }, adminId);
    expect(() =>
      updateSubscription(user.id, { periodEnd: future(9), extendDays: 1 }, adminId),
    ).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => updateSubscription(user.id, { periodEnd: 5 }, adminId)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => updateSubscription(user.id, { extendDays: -30 }, adminId)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => updateSubscription(user.id, { planId: 'free' }, adminId)).toThrow(
      expect.objectContaining({ code: 'invalid_plan' }),
    );
    updateSubscription(user.id, { periodEnd: null }, adminId);
    expect(() => updateSubscription(user.id, { extendDays: 5 }, adminId)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });

  it('answers 404 for a user without a subscription and for an unknown user', () => {
    expect(() => updateSubscription(member().id, { note: 'x' }, adminId)).toThrow(
      expect.objectContaining({ status: 404 }),
    );
    expect(() => updateSubscription('nope', { note: 'x' }, adminId)).toThrow(
      expect.objectContaining({ status: 404 }),
    );
  });

  it('records no event when nothing changed', () => {
    const user = member();
    grantSubscription({ userId: user.id, planId: 'basic', periodEnd: null, note: 'n' }, adminId);
    updateSubscription(user.id, { note: 'n' }, adminId);
    expect(queryAll("SELECT id FROM subscription_events WHERE kind = 'admin_update'")).toHaveLength(
      0,
    );
  });
});

describe('revoke', () => {
  it('removes the subscription without touching orders and answers 404 the second time', async () => {
    const user = member();
    const order = await buyMock(user, 'advanced');
    revokeSubscription(user.id, adminId);
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
    expect(queryAll('SELECT status FROM payment_orders WHERE id = ?', [order.id])).toEqual([
      { status: 'paid' },
    ]);
    expect(() => revokeSubscription(user.id, adminId)).toThrow(
      expect.objectContaining({ code: 'no_subscription', status: 404 }),
    );
  });
});

describe('list', () => {
  it('filters by plan and status, treats missing rows as free, and paginates with a cursor', () => {
    const users = ['alice-a', 'bob-bb', 'carol-c', 'dave-dd'].map((name) => member(name));
    grantSubscription({ userId: users[0]!.id, planId: 'basic', periodEnd: null }, adminId);
    grantSubscription({ userId: users[1]!.id, planId: 'advanced', periodEnd: future(3) }, adminId);
    execute('UPDATE subscriptions SET period_end = ? WHERE user_id = ?', [
      Date.now() - 1000,
      users[1]!.id,
    ]);
    expect(listSubscriptions({ status: 'permanent' }).rows.map((r) => r.username)).toEqual([
      'alice-a',
    ]);
    expect(listSubscriptions({ status: 'expired' }).rows.map((r) => r.username)).toEqual([
      'bob-bb',
    ]);
    expect(listSubscriptions({ plan: 'basic' }).rows.map((r) => r.username)).toEqual(['alice-a']);
    const free = listSubscriptions({ status: 'free' }).rows.map((r) => r.username);
    expect(free).toEqual(expect.arrayContaining(['carol-c', 'dave-dd']));
    expect(free).not.toContain('alice-a');

    const first = listSubscriptions({ limit: 2 });
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = listSubscriptions({ limit: 2, cursor: first.nextCursor });
    expect(second.rows[0]!.username > first.rows[1]!.username).toBe(true);
  });

  it('escapes LIKE wildcards in the search text', () => {
    member('under_score');
    member('underXscore');
    expect(listSubscriptions({ q: 'under_' }).rows.map((r) => r.username)).toEqual(['under_score']);
    expect(listSubscriptions({ q: '%' }).rows).toHaveLength(0);
  });

  it('rejects an unknown filter value', () => {
    expect(() => listSubscriptions({ status: 'weird' })).toThrow(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => listSubscriptions({ plan: 'weird' })).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });

  it('shows an unknown-subscription user as free and 404s an unknown user id', () => {
    expect(getAdminSubscriptionRow(member().id)).toMatchObject({ status: 'free', planId: 'free' });
    expect(() => getAdminSubscriptionRow('nope')).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe('mark refunded', () => {
  it('only refunds a paid order and optionally revokes the subscription it created', async () => {
    const user = member();
    const order = await buyMock(user, 'basic');
    const revoke = (userId: string, orderId: string): boolean => {
      if (getSubscription(userId)?.lastOrderId !== orderId) return false;
      revokeSubscription(userId, adminId);
      return true;
    };
    const refunded = markRefunded(
      order.id,
      { revokeSubscription: true, note: 'dup' },
      adminId,
      revoke,
    );
    expect(refunded.status).toBe('refunded');
    expect(getSubscription(user.id)).toBeNull();
    expect(() => markRefunded(order.id, {}, adminId, revoke)).toThrow(
      expect.objectContaining({ code: 'order_not_refundable' }),
    );
  });
});
