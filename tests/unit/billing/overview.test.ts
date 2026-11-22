import { beforeEach, describe, expect, it } from 'vitest';

import { countExhaustedMembers } from '@/lib/billing/exhaustion';
import { buildBillingOverview } from '@/lib/billing/overview';
import { DAY_MS, windowStartOf } from '@/lib/billing/pricing';
import { listSubscriptions } from '@/lib/billing/subscription-admin';
import type { Subscription } from '@/lib/billing/types';
import { execute } from '@/lib/db';
import { member, setupBilling } from './fixtures';

beforeEach(() => {
  setupBilling();
});

function insertSubscription(userId: string, planId: string, start: number, end: number | null) {
  execute(
    `INSERT OR REPLACE INTO subscriptions
       (user_id, plan_id, source, period_start, period_end, price_paid_cents, created_at, updated_at)
     VALUES (?, ?, 'admin', ?, ?, 0, 0, 0)`,
    [userId, planId, start, end],
  );
}

function useRequests(userId: string, windowStart: number, requests: number, tokens = 0) {
  execute(
    `INSERT OR REPLACE INTO plan_usage
       (user_id, window_start, requests, input_tokens, output_tokens, updated_at)
     VALUES (?, ?, ?, ?, 0, 0)`,
    [userId, windowStart, requests, tokens],
  );
}

function insertPaid(
  id: string,
  userId: string,
  provider: 'mock' | 'zpay',
  cents: number,
  paidAt: number,
  expiresAt = 0,
) {
  execute(
    `INSERT INTO payment_orders
       (id, out_trade_no, user_id, username_snapshot, plan_id, periods, action, list_cents,
        credit_cents, amount_cents, provider, pay_type, status, snapshot_json, expires_at,
        paid_at, created_at, updated_at)
     VALUES (?, ?, ?, 'payer-one', 'basic', 1, 'new', ?, 0, ?, ?, ?, 'paid', '{}', ?, ?, 0, 0)`,
    [
      id,
      `O-${id}`,
      userId,
      cents,
      cents,
      provider,
      provider === 'mock' ? 'mock' : 'alipay',
      expiresAt,
      paidAt,
    ],
  );
}

const subOf = (
  userId: string,
  planId: string,
  start: number,
  end: number | null,
): Subscription => ({
  userId,
  planId: planId as Subscription['planId'],
  source: 'admin',
  periodStart: start,
  periodEnd: end,
  pricePaidCents: 0,
  lastOrderId: null,
  note: null,
  createdAt: 0,
  updatedAt: 0,
});

describe('series30d', () => {
  it('is dense (30 UTC days ending today), keeps real and mock apart and never sums them', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const user = member('payer-one');
    insertPaid('m1', user.id, 'mock', 10, now - 2 * DAY_MS);
    insertPaid('z1', user.id, 'zpay', 20, now - 2 * DAY_MS + 1000);
    const { series30d } = buildBillingOverview(now);
    expect(series30d).toHaveLength(30);
    expect(series30d[29]?.day).toBe('2026-06-15');
    expect(series30d[0]?.day).toBe('2026-05-17');
    const day = series30d.find((entry) => entry.day === '2026-06-13');
    expect(day).toEqual({ day: '2026-06-13', realCents: 20, mockCents: 10, orders: 2 });
    expect(series30d.filter((entry) => entry.orders === 0)).toHaveLength(29);
  });

  it('respects the UTC day boundary', () => {
    const now = Date.UTC(2026, 5, 15, 0, 0, 5);
    const user = member('payer-one');
    insertPaid('a', user.id, 'mock', 10, Date.UTC(2026, 5, 14, 23, 59, 59));
    insertPaid('b', user.id, 'mock', 10, Date.UTC(2026, 5, 15, 0, 0, 0));
    const { series30d } = buildBillingOverview(now);
    expect(series30d.at(-1)).toMatchObject({ day: '2026-06-15', orders: 1 });
    expect(series30d.at(-2)).toMatchObject({ day: '2026-06-14', orders: 1 });
  });

  it('counts late settlements of the last 7 days only', () => {
    const now = Date.now();
    const user = member('payer-one');
    insertPaid('late-now', user.id, 'zpay', 10, now - 1000, now - 5000);
    insertPaid('on-time', user.id, 'zpay', 10, now - 1000, now + 5000);
    insertPaid('late-old', user.id, 'zpay', 10, now - 9 * DAY_MS, now - 9 * DAY_MS - 5000);
    expect(buildBillingOverview(now).health.lateSettled7d).toBe(1);
  });
});

describe('exhaustedMembers and the usage=exhausted filter (RW2-1)', () => {
  const now = Date.UTC(2026, 5, 15, 12);
  const month = Date.UTC(2026, 5, 1);

  it('counts a free member without a subscription row, once the monthly limit is reached', () => {
    const user = member('free-user');
    execute("UPDATE billing_plans SET monthly_request_limit = 5 WHERE id = 'free'");
    useRequests(user.id, month, 4);
    expect(countExhaustedMembers(now)).toBe(0);
    useRequests(user.id, month, 5);
    expect(countExhaustedMembers(now)).toBe(1);
  });

  it('uses the rolling 30-day window of a paid member, including a later cycle', () => {
    const user = member('paid-user');
    const start = now - 70 * DAY_MS;
    insertSubscription(user.id, 'basic', start, now + 20 * DAY_MS);
    execute("UPDATE billing_plans SET monthly_request_limit = 7 WHERE id = 'basic'");
    useRequests(user.id, start, 7);
    expect(countExhaustedMembers(now)).toBe(0);
    useRequests(user.id, start + 2 * 30 * DAY_MS, 7);
    expect(countExhaustedMembers(now)).toBe(1);
  });

  it('handles permanent grants, token limits, unlimited plans, expired plans and admins', () => {
    const permanent = member('perm-user');
    insertSubscription(permanent.id, 'advanced', now - 5 * DAY_MS, null);
    execute("UPDATE billing_plans SET monthly_token_limit = 100 WHERE id = 'advanced'");
    useRequests(permanent.id, now - 5 * DAY_MS, 1, 100);
    const unlimited = member('unlimited-user');
    insertSubscription(unlimited.id, 'enterprise', now - DAY_MS, now + DAY_MS);
    useRequests(unlimited.id, now - DAY_MS, 999_999, 999_999);
    const expired = member('expired-user');
    insertSubscription(expired.id, 'basic', now - 60 * DAY_MS, now - DAY_MS);
    execute("UPDATE billing_plans SET monthly_request_limit = 3 WHERE id = 'free'");
    useRequests(expired.id, month, 3);
    expect(countExhaustedMembers(now)).toBe(2);
    execute("UPDATE users SET role = 'admin' WHERE id = ?", [permanent.id]);
    expect(countExhaustedMembers(now)).toBe(1);
  });

  it('keeps the counter equal to the size of the filtered list', () => {
    execute("UPDATE billing_plans SET monthly_request_limit = 2 WHERE id = 'free'");
    for (let index = 0; index < 5; index += 1) {
      const user = member(`bulk-${index}`);
      if (index % 2 === 0) useRequests(user.id, month, 2);
    }
    const listed = listSubscriptions({ usage: 'exhausted', limit: 100 }, now);
    expect(listed.rows).toHaveLength(countExhaustedMembers(now));
    expect(listed.rows).toHaveLength(3);
  });

  it('matches windowStartOf at random period starts and instants (SQL = TypeScript)', () => {
    const user = member('random-user');
    execute("UPDATE billing_plans SET monthly_request_limit = 1 WHERE id = 'basic'");
    let seed = 12345;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 150; round += 1) {
      const at = Date.UTC(2026, 0, 1) + Math.floor(random() * 400 * DAY_MS);
      const start = at - Math.floor(random() * 200 * DAY_MS) + (round % 7 === 0 ? 5 * DAY_MS : 0);
      const end = round % 3 === 0 ? null : at + Math.floor(random() * 90 * DAY_MS) + 1;
      execute('DELETE FROM plan_usage');
      insertSubscription(user.id, 'basic', start, end);
      const window = windowStartOf(subOf(user.id, 'basic', start, end), at);
      useRequests(user.id, window, 1);
      expect(countExhaustedMembers(at), `round ${round}`).toBe(1);
      execute('DELETE FROM plan_usage');
      useRequests(user.id, window - 1, 1);
      expect(countExhaustedMembers(at), `neighbour ${round}`).toBe(0);
    }
  });

  it('rejects an unknown usage filter', () => {
    expect(() => listSubscriptions({ usage: 'low' })).toThrow();
  });
});
