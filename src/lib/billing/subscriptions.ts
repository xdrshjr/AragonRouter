import { execute, nullable, queryOne, withTransaction } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { appendEvent } from './events';
import { getDefaultPlan, getDefaultPlanTier, getPlan } from './plans';
import { isActiveSubscription, windowStartOf } from './pricing';
import type {
  BillingPlan,
  Entitlement,
  PlanId,
  Subscription,
  SubscriptionEventKind,
  SubscriptionSource,
} from './types';

/**
 * Subscription repository and lifecycle (spec 5.3, 5.4). `applySubscriptionChange` is the only
 * writer of `subscriptions` rows and of `users.tier` (B-1): row, tier projection and audit
 * event always land in one transaction.
 */

interface SubscriptionRow {
  user_id: string;
  plan_id: PlanId;
  source: SubscriptionSource;
  period_start: number;
  period_end: number | null;
  price_paid_cents: number;
  last_order_id: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
}

function toSubscription(row: SubscriptionRow): Subscription {
  return {
    userId: String(row.user_id),
    planId: row.plan_id,
    source: row.source,
    periodStart: Number(row.period_start),
    periodEnd: row.period_end === null ? null : Number(row.period_end),
    pricePaidCents: Number(row.price_paid_cents),
    lastOrderId: row.last_order_id,
    note: row.note,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** The raw subscription row, expired or not. `null` = no row = free plan. */
export function getSubscription(userId: string): Subscription | null {
  const row = queryOne<SubscriptionRow>('SELECT * FROM subscriptions WHERE user_id = ?', [userId]);
  return row ? toSubscription(row) : null;
}

/** What to write: the next state of a user's subscription row, or `null` to delete it. */
export interface SubscriptionDraft {
  planId: PlanId;
  source: SubscriptionSource;
  periodStart: number;
  periodEnd: number | null;
  pricePaidCents: number;
  lastOrderId?: string | null;
  note?: string | null;
}

export interface SubscriptionChange {
  userId: string;
  /** `null` removes the row (cancel / expire / revoke: back to the free plan). */
  next: SubscriptionDraft | null;
  event: SubscriptionEventKind;
  actor: string;
  orderId?: string | null;
  detail?: string | null;
}

function upsertRow(userId: string, next: SubscriptionDraft, now: number): void {
  execute(
    `INSERT INTO subscriptions
       (user_id, plan_id, source, period_start, period_end, price_paid_cents,
        last_order_id, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       plan_id = excluded.plan_id, source = excluded.source,
       period_start = excluded.period_start, period_end = excluded.period_end,
       price_paid_cents = excluded.price_paid_cents, last_order_id = excluded.last_order_id,
       note = excluded.note, updated_at = excluded.updated_at`,
    [
      userId,
      next.planId,
      next.source,
      next.periodStart,
      nullable(next.periodEnd),
      next.pricePaidCents,
      nullable(next.lastOrderId),
      nullable(next.note),
      now,
      now,
    ],
  );
}

/**
 * Project the plan's model tier onto `users.tier` (B-1). Administrators keep their own tier
 * semantics (they are unrestricted regardless of it).
 */
function projectTier(userId: string, tier: string, now: number): void {
  execute(
    "UPDATE users SET tier = ?, updated_at = ? WHERE id = ? AND role != 'admin' AND tier != ?",
    [tier, now, userId, tier],
  );
}

/**
 * Apply one subscription change atomically: row, `users.tier` projection and audit event.
 * Nested inside a caller's transaction it simply joins it (the order settlement does).
 *
 * @returns the row after the change (`null` when it was removed).
 */
export function applySubscriptionChange(
  change: SubscriptionChange,
  now: number = Date.now(),
): Subscription | null {
  return withTransaction(() => {
    const before = getSubscription(change.userId);
    let tier = getDefaultPlanTier() as string;
    if (change.next) {
      upsertRow(change.userId, change.next, now);
      tier = getPlan(change.next.planId)?.tier ?? tier;
    } else {
      execute('DELETE FROM subscriptions WHERE user_id = ?', [change.userId]);
    }
    projectTier(change.userId, tier, now);
    appendEvent(
      {
        userId: change.userId,
        kind: change.event,
        fromPlan: before?.planId ?? 'free',
        toPlan: change.next?.planId ?? 'free',
        periodEnd: change.next?.periodEnd ?? null,
        orderId: change.orderId,
        actor: change.actor,
        detail: change.detail,
      },
      now,
    );
    return change.next ? getSubscription(change.userId) : null;
  });
}

/**
 * Lazy expiry (B-10): a paid row whose period has run out is removed on the spot.
 * Every read path calls this, so correctness never depends on the maintenance beat.
 *
 * @returns `true` when a row was expired by this call.
 */
export function expireIfDue(userId: string, now: number = Date.now()): boolean {
  const sub = getSubscription(userId);
  if (!sub || sub.planId === 'free' || sub.periodEnd === null || sub.periodEnd > now) return false;
  return withTransaction(() => {
    const current = getSubscription(userId);
    if (!current || current.periodEnd === null || current.periodEnd > now) return false;
    applySubscriptionChange(
      { userId, next: null, event: 'expired', actor: 'system', detail: `from ${current.planId}` },
      now,
    );
    return true;
  });
}

/**
 * The live entitlement of a user: subscription (expired rows already collected), plan and the
 * metering window. Administrators are exempt (PD-7). Throws when the catalogue cannot be read;
 * the gate catches that and fails closed to the free limits (B-7).
 */
export function resolveEntitlement(userId: string, now: number = Date.now()): Entitlement {
  const user = getUserById(userId);
  const exempt = user?.role === 'admin';
  if (!exempt) expireIfDue(userId, now);
  const subscription = exempt ? null : getSubscription(userId);
  const live = isActiveSubscription(subscription, now) ? subscription : null;
  const plan: BillingPlan | null = live ? getPlan(live.planId) : getDefaultPlan();
  if (!plan) throw new Error(`billing plan ${live?.planId ?? 'free'} is missing`);
  return {
    plan,
    subscription: live,
    exempt,
    windowStart: windowStartOf(live, now),
    failedClosed: false,
  };
}

/** Remove everything the account's *current* state holds (orders and events stay, B-12). */
export function purgeAccountBilling(userId: string): void {
  withTransaction(() => {
    execute('DELETE FROM subscriptions WHERE user_id = ?', [userId]);
    execute('DELETE FROM plan_usage WHERE user_id = ?', [userId]);
  });
}

/** Number of live (paid, unexpired) subscriptions: used by the overview. */
export function countActiveSubscriptions(now: number = Date.now()): number {
  const row = queryOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM subscriptions WHERE plan_id != 'free' " +
      'AND (period_end IS NULL OR period_end > ?)',
    [now],
  );
  return row ? Number(row.n) : 0;
}
