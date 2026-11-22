import { queryOne } from '@/lib/db';
import { readZPayCredentials } from './config';
import { appendEvent } from './events';
import type { GatewayBreaker } from './gateway-breaker';
import { listLateSweepCandidates } from './orders';
import { formatCents } from './pricing';
import { settleOrder } from './settle';
import type { PaymentOrder } from './types';

/**
 * Late-payment sweep (spec 15.3 W2-1). A ZPay QR code can outlive our own 30-minute order
 * window, and self-hosted installs often sit behind NAT where the GET callback never arrives.
 * So for 24 hours after creation, expired / cancelled ZPay orders are asked about on a ladder
 * (every minute, then 5 min, then 30 min). Only "gateway says paid AND the amount matches"
 * fulfils (R1); anything uncertain leaves the order exactly as it is (B-13).
 */

export const LATE_SWEEP_WINDOW_MS = 24 * 3_600_000;
export const LATE_SWEEP_BATCH = 10;
export const LATE_SWEEP_CANDIDATE_CAP = 50;

const MINUTE = 60_000;

/** How long to wait between two queries of an order that was closed `sinceClosedMs` ago. */
export function lateSweepIntervalMs(sinceClosedMs: number): number {
  if (sinceClosedMs < 10 * MINUTE) return MINUTE;
  if (sinceClosedMs < 120 * MINUTE) return 5 * MINUTE;
  return 30 * MINUTE;
}

/** B-14: only ZPay orders that were closed by time or by a newer order, inside the window. */
export function isLateSweepDue(order: PaymentOrder, now: number): boolean {
  if (order.provider !== 'zpay') return false;
  if (order.status !== 'expired' && order.status !== 'cancelled') return false;
  if (now - order.createdAt >= LATE_SWEEP_WINDOW_MS) return false;
  if (order.lastQueriedAt === null) return true;
  return now - order.lastQueriedAt >= lateSweepIntervalMs(now - order.updatedAt);
}

/** Write one `amount_mismatch` event per order, ever (RW2-2); returns whether it was written. */
export function recordMismatchOnce(
  order: PaymentOrder,
  gatewayCents: number | null,
  now: number,
): boolean {
  const known = queryOne(
    "SELECT 1 AS found FROM subscription_events WHERE order_id = ? AND kind = 'amount_mismatch' LIMIT 1",
    [order.id],
  );
  if (known) return false;
  const gateway = gatewayCents === null ? 'unknown' : formatCents(gatewayCents);
  appendEvent(
    {
      userId: order.userId,
      kind: 'amount_mismatch',
      orderId: order.id,
      actor: 'system',
      detail: `gateway reports paid ${gateway} yuan, order expects ${formatCents(order.amountCents)} yuan`,
    },
    now,
  );
  return true;
}

export interface LateSweepSummary {
  checked: number;
  settled: number;
  mismatched: number;
}

/** One sweep inside a beat; the breaker decides when to stop asking. */
export async function sweepLateOrders(
  now: number,
  breaker: GatewayBreaker,
): Promise<LateSweepSummary> {
  const summary: LateSweepSummary = { checked: 0, settled: 0, mismatched: 0 };
  // Independent of the current payment mode (RV-2): money already in flight must still land.
  if (!readZPayCredentials()) return summary;
  const due = listLateSweepCandidates(now - LATE_SWEEP_WINDOW_MS, LATE_SWEEP_CANDIDATE_CAP)
    .filter((order) => isLateSweepDue(order, now))
    .slice(0, LATE_SWEEP_BATCH);
  for (const order of due) {
    const answer = await breaker.ask(order, { touchAt: now });
    if (answer.state === 'unknown') break;
    summary.checked += 1;
    if (answer.state === 'paid') {
      const result = settleOrder(
        order.id,
        { source: 'maintenance', actor: 'system', tradeNo: answer.tradeNo },
        now,
      );
      if (!result.already) summary.settled += 1;
    } else if (answer.state === 'mismatch' && recordMismatchOnce(order, answer.gatewayCents, now)) {
      summary.mismatched += 1;
    }
  }
  return summary;
}
