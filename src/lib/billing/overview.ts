import { queryAll, queryOne } from '@/lib/db';
import { readBillingConfig } from './config';
import { countUsersWithoutSubscription } from './backfill';
import { countExhaustedMembers } from './exhaustion';
import { readPaymentHealth, type PaymentHealth } from './health';
import { countSubscribersByPlan } from './plans';
import { DAY_MS } from './pricing';
import type { PlanId } from './types';

/** Single read-only aggregate for the administrator overview strip (spec 7.3). */
export interface BillingOverview {
  subscribersByPlan: Record<PlanId, number>;
  expiringIn7d: number;
  pendingOrders: number;
  revenue30d: { realCents: number; mockCents: number; paidOrders: number };
  mockModeOn: boolean;
  usersWithoutSubscription: number;
  ordersNeedingAttention: number;
  health: PaymentHealth & { lateSettled7d: number; exhaustedMembers: number };
  /** Dense, 30 UTC days ending today; real and mock money are never summed together. */
  series30d: RevenueDay[];
}

export interface RevenueDay {
  day: string;
  realCents: number;
  mockCents: number;
  orders: number;
}

function count(sql: string, params: number[] = []): number {
  const row = queryOne<{ n: number }>(sql, params);
  return row ? Number(row.n) : 0;
}

/** Paid orders per UTC day and provider for the last 30 days, missing days filled with 0. */
export function buildRevenueSeries(now: number): RevenueDay[] {
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const firstDay = todayStart - 29 * DAY_MS;
  const rows = queryAll<{ day: string; provider: string; cents: number; n: number }>(
    `SELECT date(paid_at / 1000, 'unixepoch') AS day, provider,
            SUM(amount_cents) AS cents, COUNT(*) AS n
       FROM payment_orders WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?
      GROUP BY day, provider`,
    [firstDay, todayStart + DAY_MS],
  );
  const series = new Map<string, RevenueDay>();
  for (let index = 0; index < 30; index += 1) {
    const day = new Date(firstDay + index * DAY_MS).toISOString().slice(0, 10);
    series.set(day, { day, realCents: 0, mockCents: 0, orders: 0 });
  }
  for (const row of rows) {
    const entry = series.get(row.day);
    if (!entry) continue;
    if (row.provider === 'zpay') entry.realCents += Number(row.cents);
    else entry.mockCents += Number(row.cents);
    entry.orders += Number(row.n);
  }
  return [...series.values()];
}

/** Subscribers are counted only while live; revenue keeps mock and real strictly apart. */
export function buildBillingOverview(now: number = Date.now()): BillingOverview {
  const byPlan = countSubscribersByPlan();
  const withoutSubscription = countUsersWithoutSubscription();
  const revenue = (provider: string): number =>
    count(
      'SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payment_orders ' +
        `WHERE provider = '${provider}' AND status = 'paid' AND paid_at >= ?`,
      [now - 30 * DAY_MS],
    );
  return {
    subscribersByPlan: { ...byPlan, free: withoutSubscription },
    expiringIn7d: count(
      "SELECT COUNT(*) AS n FROM subscriptions WHERE plan_id != 'free' " +
        'AND period_end IS NOT NULL AND period_end > ? AND period_end <= ?',
      [now, now + 7 * DAY_MS],
    ),
    pendingOrders: count("SELECT COUNT(*) AS n FROM payment_orders WHERE status = 'pending'"),
    revenue30d: {
      realCents: revenue('zpay'),
      mockCents: revenue('mock'),
      paidOrders: count(
        "SELECT COUNT(*) AS n FROM payment_orders WHERE status = 'paid' AND paid_at >= ?",
        [now - 30 * DAY_MS],
      ),
    },
    mockModeOn: readBillingConfig().paymentMode === 'mock',
    usersWithoutSubscription: withoutSubscription,
    ordersNeedingAttention: count(
      "SELECT COUNT(*) AS n FROM payment_orders WHERE status = 'paid' AND fulfilled_at IS NULL",
    ),
    health: {
      ...readPaymentHealth(),
      lateSettled7d: count(
        "SELECT COUNT(*) AS n FROM payment_orders WHERE status = 'paid' AND paid_at > expires_at " +
          'AND paid_at >= ?',
        [now - 7 * DAY_MS],
      ),
      exhaustedMembers: countExhaustedMembers(now),
    },
    series30d: buildRevenueSeries(now),
  };
}
