import { execute, withTransaction } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { appendEvent } from './events';
import { BillingError, OrderStateError } from './errors';
import { getPlan } from './plans';
import { DAY_MS, isActiveSubscription, isHigherTier } from './pricing';
import { expireIfDue, getSubscription, applySubscriptionChange } from './subscriptions';
import { expireOrder, getOrder, touchQueried } from './orders';
import { getProviderFor } from './providers';
import type { PaymentOrder, SubscriptionEventKind } from './types';

/**
 * The one settlement path (spec 5.2, 5.3.1): notify, active query, admin requery and the mock
 * cashier all end in {@link settleOrder}. It is synchronous (no `await` inside the
 * transaction, B-2) and never throws a business error: a throw would roll back, make the
 * notify answer `fail` and have ZPay retry forever.
 */

export interface SettleEvidence {
  source: 'notify' | 'query' | 'admin_requery' | 'mock' | 'maintenance';
  /** Event actor: `zpay`, `user:<id>`, `admin:<id>` or `system`. */
  actor: string;
  tradeNo?: string | null;
}

export type Fulfilment = 'activated' | 'renewed' | 'upgraded' | 'skipped';

export interface SettleResult {
  /** `true` when the order had already been paid (idempotent no-op). */
  already: boolean;
  order: PaymentOrder;
  fulfilment: Fulfilment | null;
}

/** States an order may be paid from. A mock order has no "late money", only `pending`. */
function payableFrom(order: PaymentOrder): string[] {
  return order.provider === 'mock' ? ['pending'] : ['pending', 'expired', 'cancelled', 'failed'];
}

interface Outcome {
  fulfilment: Fulfilment;
  detail?: string;
  drift?: boolean;
}

/** Decide and apply the subscription effect of a paid order against the *current* state. */
function applyPaidOrder(order: PaymentOrder, now: number): Outcome {
  if (!getUserById(order.userId)) {
    return { fulfilment: 'skipped', detail: 'the account no longer exists' };
  }
  expireIfDue(order.userId, now);
  const current = getSubscription(order.userId);
  const span = order.periods * order.snapshot.periodDays * DAY_MS;
  const common = { source: 'purchase' as const, lastOrderId: order.id };
  const actor = `user:${order.userId}`;
  const live = isActiveSubscription(current, now) ? current : null;

  if (!live) {
    applySubscriptionChange(
      {
        userId: order.userId,
        next: {
          ...common,
          planId: order.planId,
          periodStart: now,
          periodEnd: now + span,
          pricePaidCents: order.listCents,
        },
        event: 'activated',
        actor,
        orderId: order.id,
      },
      now,
    );
    return { fulfilment: 'activated' };
  }
  if (live.periodEnd === null) {
    return { fulfilment: 'skipped', detail: 'a permanent grant is active' };
  }
  if (live.planId === order.planId) {
    applySubscriptionChange(
      {
        userId: order.userId,
        next: {
          ...common,
          planId: order.planId,
          periodStart: live.periodStart,
          periodEnd: Math.max(now, live.periodEnd) + span,
          pricePaidCents: live.pricePaidCents + order.amountCents,
          note: live.note,
        },
        event: 'renewed',
        actor,
        orderId: order.id,
      },
      now,
    );
    return { fulfilment: 'renewed' };
  }
  const target = getPlan(order.planId);
  const held = getPlan(live.planId);
  if (!target || !held || !isHigherTier(target, held)) {
    return { fulfilment: 'skipped', detail: `a ${live.planId} subscription is active` };
  }
  applySubscriptionChange(
    {
      userId: order.userId,
      next: {
        ...common,
        planId: order.planId,
        periodStart: now,
        periodEnd: now + span,
        pricePaidCents: order.listCents,
      },
      event: 'upgraded',
      actor,
      orderId: order.id,
    },
    now,
  );
  return { fulfilment: 'upgraded', drift: order.action !== 'upgrade' };
}

function recordOutcome(order: PaymentOrder, outcome: Outcome, now: number): void {
  const base = { userId: order.userId, orderId: order.id, actor: 'system', toPlan: order.planId };
  const kind = (value: SubscriptionEventKind): SubscriptionEventKind => value;
  if (outcome.fulfilment === 'skipped') {
    appendEvent({ ...base, kind: kind('fulfillment_skipped'), detail: outcome.detail }, now);
    return;
  }
  execute('UPDATE payment_orders SET fulfilled_at = ? WHERE id = ?', [now, order.id]);
  if (outcome.drift) {
    appendEvent(
      { ...base, kind: kind('fulfillment_drift'), detail: 'upgrade without a quoted credit' },
      now,
    );
  }
}

/**
 * Mark an order paid and fulfil it, exactly once.
 *
 * @returns `{already:true}` when another path got there first.
 * @throws only on infrastructure failure (SQLite); the transaction then rolls back.
 */
export function settleOrder(
  orderId: string,
  evidence: SettleEvidence,
  now: number = Date.now(),
): SettleResult {
  return withTransaction(() => {
    const before = getOrder(orderId);
    if (!before) throw new BillingError('not_found', 'order not found', 404);
    const sources = payableFrom(before);
    const changed = execute(
      `UPDATE payment_orders
          SET status = 'paid', paid_at = ?, trade_no = COALESCE(?, trade_no),
              notified_at = CASE WHEN ? = 'notify' THEN ? ELSE notified_at END, updated_at = ?
        WHERE id = ? AND status IN (${sources.map(() => '?').join(', ')})`,
      [now, evidence.tradeNo ?? null, evidence.source, now, now, orderId, ...sources],
    ).changes;
    if (changed === 0) return { already: true, order: before, fulfilment: null };

    const order = getOrder(orderId) as PaymentOrder;
    appendEvent(
      {
        userId: order.userId,
        kind: 'order_paid',
        orderId,
        toPlan: order.planId,
        actor: evidence.actor,
        detail: `${evidence.source}; was ${before.status}`,
      },
      now,
    );
    const outcome = applyPaidOrder(order, now);
    recordOutcome(order, outcome, now);
    return {
      already: false,
      order: getOrder(orderId) as PaymentOrder,
      fulfilment: outcome.fulfilment,
    };
  });
}

/** Throttle between two active queries of the same order (polling path). */
export const QUERY_THROTTLE_MS = 3_000;

/**
 * Poll a still-open order: lazily expire it past its TTL and, for ZPay, ask the gateway
 * whether the money arrived (the fallback when the notify never came). Gateway trouble is
 * swallowed here (the caller still has a valid order to show); the next poll retries.
 */
export async function refreshPendingOrder(
  order: PaymentOrder,
  now: number = Date.now(),
): Promise<PaymentOrder> {
  if (order.status !== 'pending') return order;
  if (order.provider === 'zpay' && now - (order.lastQueriedAt ?? 0) >= QUERY_THROTTLE_MS) {
    touchQueried(order.id, now);
    try {
      const state = await getProviderFor('zpay').queryOrder(order.outTradeNo);
      if (state.paid && state.amountCents === order.amountCents) {
        return settleOrder(
          order.id,
          { source: 'query', actor: 'zpay', tradeNo: state.tradeNo },
          now,
        ).order;
      }
    } catch (error) {
      console.warn(
        '[billing] order status query failed:',
        error instanceof Error ? error.name : error,
      );
    }
  }
  if (order.expiresAt <= now) expireOrder(order.id, now);
  return getOrder(order.id) ?? order;
}

export interface RequeryResult {
  order: PaymentOrder;
  changed: boolean;
}

/**
 * Administrator re-query: ask ZPay and settle when it reports a matching payment.
 *
 * @throws BillingError `not_a_zpay_order` (409), `payment_gateway_unavailable` (502).
 */
export async function requeryOrder(
  order: PaymentOrder,
  actorId: string,
  now: number = Date.now(),
): Promise<RequeryResult> {
  if (order.provider !== 'zpay') {
    throw new OrderStateError('not_a_zpay_order', 'only ZPay orders can be re-queried');
  }
  const state = await getProviderFor('zpay').queryOrder(order.outTradeNo);
  touchQueried(order.id, now);
  if (!state.paid || state.amountCents !== order.amountCents) return { order, changed: false };
  const settled = settleOrder(
    order.id,
    { source: 'admin_requery', actor: `admin:${actorId}`, tradeNo: state.tradeNo },
    now,
  );
  return { order: settled.order, changed: !settled.already };
}
