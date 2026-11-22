import { queryOne } from '@/lib/db';
import { readBillingConfig } from './config';
import { countUsersWithoutSubscription } from './backfill';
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
}

function count(sql: string, params: number[] = []): number {
  const row = queryOne<{ n: number }>(sql, params);
  return row ? Number(row.n) : 0;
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
  };
}
