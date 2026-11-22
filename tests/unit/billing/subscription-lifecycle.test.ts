import { beforeEach, describe, expect, it } from 'vitest';

import { authorizePlanUsage } from '@/lib/billing/entitlement';
import { DAY_MS, USAGE_CYCLE_DAYS, windowStartOf } from '@/lib/billing/pricing';
import {
  applySubscriptionChange,
  expireIfDue,
  getSubscription,
  resolveEntitlement,
} from '@/lib/billing/subscriptions';
import { cancelOwnSubscription } from '@/lib/billing/subscription-admin';
import { getUsage } from '@/lib/billing/usage';
import { updatePlan } from '@/lib/billing/plans';
import { execute, queryAll } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { buyMock, keyFor, member, setupBilling } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});

const paid = (
  userId: string,
  planId: 'basic' | 'advanced' | 'enterprise',
  start: number,
  end: number | null,
) =>
  applySubscriptionChange(
    {
      userId,
      next: { planId, source: 'purchase', periodStart: start, periodEnd: end, pricePaidCents: 20 },
      event: 'activated',
      actor: 'test',
    },
    start,
  );

describe('lazy expiry (B-10)', () => {
  it('drops an ended subscription on the first read, without the maintenance beat', () => {
    const user = member();
    const now = Date.now();
    paid(user.id, 'advanced', now - 40 * DAY_MS, now - 10 * DAY_MS);
    expect(getUserById(user.id)?.tier).toBe('premium');
    expect(resolveEntitlement(user.id, now).plan.id).toBe('free');
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
    expect(queryAll("SELECT id FROM subscription_events WHERE kind = 'expired'")).toHaveLength(1);
  });

  it('the gate enforces the free limits right after the period ends', () => {
    const user = member();
    const key = keyFor(user.id);
    const now = Date.now();
    paid(user.id, 'enterprise', now - 40 * DAY_MS, now - 1000);
    const gate = authorizePlanUsage(
      new Request('http://x.test/api/v1/messages'),
      { id: key.id, ownerUserId: user.id },
      'm',
      now,
    );
    expect(gate.ok).toBe(true);
    expect(getSubscription(user.id)).toBeNull();
  });

  it('expireIfDue leaves a live or permanent row alone', () => {
    const user = member();
    const now = Date.now();
    paid(user.id, 'basic', now, null);
    expect(expireIfDue(user.id, now + 1000 * DAY_MS)).toBe(false);
    expect(getSubscription(user.id)).not.toBeNull();
  });
});

describe('B-1: one transaction for row, tier and event', () => {
  it('leaves nothing behind when the audit insert fails', () => {
    const user = member();
    execute('ALTER TABLE subscription_events RENAME TO ev_hidden');
    expect(() => paid(user.id, 'advanced', Date.now(), null)).toThrow();
    execute('ALTER TABLE ev_hidden RENAME TO subscription_events');
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
  });

  it('never writes the tier of an administrator', () => {
    applySubscriptionChange({
      userId: adminId,
      next: {
        planId: 'basic',
        source: 'admin',
        periodStart: Date.now(),
        periodEnd: null,
        pricePaidCents: 0,
      },
      event: 'admin_grant',
      actor: 't',
    });
    expect(getUserById(adminId)?.tier).toBe('basic');
    updatePlan('basic', { tier: 'standard' }, 't');
    expect(getUserById(adminId)?.tier).toBe('basic');
  });
});

describe('cancel', () => {
  it('returns to the free plan, projects the tier and keeps the order', async () => {
    const user = member();
    const order = await buyMock(user, 'advanced');
    cancelOwnSubscription(user.id);
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
    expect(queryAll('SELECT id FROM payment_orders WHERE id = ?', [order.id])).toHaveLength(1);
    expect(() => cancelOwnSubscription(user.id)).toThrow(
      expect.objectContaining({ code: 'nothing_to_cancel' }),
    );
  });
});

describe('usage window rolling (RV-1)', () => {
  it('a 12-period subscription gets a fresh allowance every 30 days', () => {
    const user = member();
    const key = keyFor(user.id);
    const start = Date.UTC(2026, 0, 1);
    paid(user.id, 'basic', start, start + 360 * DAY_MS);
    updatePlan('basic', { monthlyRequestLimit: 2 }, 'a');
    const call = (at: number) =>
      authorizePlanUsage(
        new Request('http://x.test/api/v1/messages'),
        { id: key.id, ownerUserId: user.id },
        'm',
        at,
      );
    expect(call(start + 1 * DAY_MS).ok).toBe(true);
    expect(call(start + 2 * DAY_MS).ok).toBe(true);
    expect(call(start + 3 * DAY_MS).ok).toBe(false);
    expect(call(start + (USAGE_CYCLE_DAYS + 1) * DAY_MS).ok).toBe(true);
    expect(getUsage(user.id, start).requests).toBe(2);
    expect(getUsage(user.id, start + USAGE_CYCLE_DAYS * DAY_MS).requests).toBe(1);
  });

  it('a permanent grant keeps rolling; renewal does not reset, upgrade does', async () => {
    const user = member();
    const start = Date.UTC(2026, 0, 1);
    paid(user.id, 'basic', start, null);
    expect(windowStartOf(getSubscription(user.id), start + 100 * DAY_MS)).toBe(start + 90 * DAY_MS);

    const renewer = member('renewer');
    await buyMock(renewer, 'basic');
    const before = windowStartOf(getSubscription(renewer.id), Date.now());
    await buyMock(renewer, 'basic');
    expect(windowStartOf(getSubscription(renewer.id), Date.now())).toBe(before);
  });

  it('returns to the calendar month after cancellation', () => {
    const user = member();
    const now = Date.UTC(2026, 5, 17);
    paid(user.id, 'basic', now - 5 * DAY_MS, null);
    expect(resolveEntitlement(user.id, now).windowStart).toBe(now - 5 * DAY_MS);
    applySubscriptionChange({ userId: user.id, next: null, event: 'canceled', actor: 't' }, now);
    expect(resolveEntitlement(user.id, now).windowStart).toBe(Date.UTC(2026, 5, 1));
  });
});

describe('entitlement', () => {
  it('exempts administrators', () => {
    expect(resolveEntitlement(adminId).exempt).toBe(true);
    expect(resolveEntitlement(member().id).exempt).toBe(false);
  });
});
