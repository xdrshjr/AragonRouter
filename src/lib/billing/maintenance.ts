import { execute, queryAll } from '@/lib/db';
import { getBillingJobsMode } from '@/lib/env';
import { backfillLegacySubscriptions } from './backfill';
import { readZPayCredentials } from './config';
import { pruneEvents } from './events';
import { createGatewayBreaker, type GatewayAnswer, type GatewayBreaker } from './gateway-breaker';
import { recordMismatchOnce, sweepLateOrders } from './late-sweep';
import { expireOrder, listDuePendingOrders, listQueryCandidates } from './orders';
import { ensureBillingSeed } from './plans';
import type { PaymentProvider } from './providers';
import { settleOrder } from './settle';
import { expireIfDue } from './subscriptions';
import { pruneUsage } from './usage';

/**
 * 60-second billing upkeep (spec 5.9). Each duty is isolated: one failing never stops the
 * others. Correctness never depends on this beat: expiry is also lazy (B-10) and settlement is
 * also driven by notify and by polling.
 */

const BEAT_MS = 60_000;
const DAY = 86_400_000;
const EXPIRE_BATCH = 50;
const QUERY_BATCH = 20;
const SUBSCRIPTION_BATCH = 200;
const FINISHED_ORDER_RETENTION_DAYS = 400;
const SLOW_BEAT_MS = 30_000;

export interface BeatSummary {
  expiredSubscriptions: number;
  expiredOrders: number;
  settledOrders: number;
  /** Of `settledOrders`: money that arrived after the order had already been closed. */
  lateSettled: number;
  pruned: number;
}

function expireDueSubscriptions(now: number): number {
  const rows = queryAll<{ user_id: string }>(
    'SELECT user_id FROM subscriptions WHERE period_end IS NOT NULL AND period_end <= ? LIMIT ?',
    [now, SUBSCRIPTION_BATCH],
  );
  return rows.filter((row) => expireIfDue(row.user_id, now)).length;
}

function pruneOld(now: number): number {
  const finished = execute(
    "DELETE FROM payment_orders WHERE status IN ('failed', 'cancelled', 'expired') AND created_at < ?",
    [now - FINISHED_ORDER_RETENTION_DAYS * DAY],
  ).changes;
  return pruneUsage(now) + pruneEvents(now) + finished;
}

function settleFromGateway(orderId: string, tradeNo: string | null, now: number) {
  return settleOrder(orderId, { source: 'maintenance', actor: 'system', tradeNo }, now);
}

/**
 * Pending orders past their window. "Unknown" (gateway down / breaker open) still expires the
 * order locally: late money is rescued by the sweep, and settlement accepts `expired` (B-13).
 */
async function expireDueOrders(
  now: number,
  breaker: GatewayBreaker,
): Promise<{ expired: number; settled: number }> {
  let expired = 0;
  let settled = 0;
  const gatewayReady = readZPayCredentials() !== null;
  for (const order of listDuePendingOrders(now, EXPIRE_BATCH)) {
    const answer: GatewayAnswer =
      order.provider === 'zpay' && gatewayReady ? await breaker.ask(order) : { state: 'unpaid' };
    if (answer.state === 'paid') {
      settleFromGateway(order.id, answer.tradeNo, now);
      settled += 1;
      continue;
    }
    if (answer.state === 'mismatch') recordMismatchOnce(order, answer.gatewayCents, now);
    if (expireOrder(order.id, now)) expired += 1;
  }
  return { expired, settled };
}

async function queryOpenOrders(now: number, breaker: GatewayBreaker): Promise<number> {
  if (!readZPayCredentials()) return 0;
  let settled = 0;
  for (const order of listQueryCandidates(now, QUERY_BATCH)) {
    const answer = await breaker.ask(order, { touchAt: now });
    if (answer.state === 'unknown') break;
    if (answer.state === 'mismatch') recordMismatchOnce(order, answer.gatewayCents, now);
    if (answer.state !== 'paid') continue;
    if (!settleFromGateway(order.id, answer.tradeNo, now).already) settled += 1;
  }
  return settled;
}

async function guarded<T>(label: string, fallback: T, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    console.warn(`[billing] ${label} failed:`, error instanceof Error ? error.message : error);
    return fallback;
  }
}

export interface BeatDeps {
  gateway?: PaymentProvider;
  clock?: () => number;
}

/**
 * One beat. Gateway-free duties (subscription expiry, retention) run first so a slow gateway
 * cannot hold them; everything that talks to ZPay then shares one breaker.
 */
export async function runBillingBeat(
  now: number = Date.now(),
  deps: BeatDeps = {},
): Promise<BeatSummary> {
  const startedAt = Date.now();
  const expiredSubscriptions = await guarded('subscription expiry', 0, () =>
    expireDueSubscriptions(now),
  );
  const pruned = await guarded('retention', 0, () => pruneOld(now));
  const breaker = createGatewayBreaker({ gateway: deps.gateway, clock: deps.clock });
  const orders = await guarded('order expiry', { expired: 0, settled: 0 }, () =>
    expireDueOrders(now, breaker),
  );
  const queried = await guarded('order status queries', 0, () => queryOpenOrders(now, breaker));
  const late = await guarded('late payment sweep', { checked: 0, settled: 0, mismatched: 0 }, () =>
    sweepLateOrders(now, breaker),
  );
  const elapsed = Date.now() - startedAt;
  if (elapsed > SLOW_BEAT_MS) console.warn(`[billing] beat took ${elapsed}ms`);
  return {
    expiredSubscriptions,
    expiredOrders: orders.expired,
    settledOrders: orders.settled + queried + late.settled,
    lateSettled: late.settled,
    pruned,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
let beating = false;

async function beat(): Promise<void> {
  if (beating) return;
  beating = true;
  try {
    await runBillingBeat();
  } finally {
    beating = false;
  }
}

/**
 * Called from `instrumentation.ts`: seed the catalogue, backfill existing members once, and
 * start the beat unless `BILLING_JOBS=off`.
 */
export function startBillingMaintenance(): void {
  ensureBillingSeed();
  try {
    backfillLegacySubscriptions();
  } catch (error) {
    console.warn(
      '[billing] legacy backfill failed:',
      error instanceof Error ? error.message : error,
    );
  }
  if (getBillingJobsMode() === 'off' || timer) return;
  timer = setInterval(() => void beat(), BEAT_MS);
  timer.unref?.();
}

export function stopBillingMaintenanceForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  beating = false;
}

/** Whether the periodic beat is currently scheduled (tests). */
export function isBillingBeatScheduled(): boolean {
  return timer !== null;
}
