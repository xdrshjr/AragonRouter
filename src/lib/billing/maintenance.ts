import { execute, queryAll } from '@/lib/db';
import { getBillingJobsMode } from '@/lib/env';
import { backfillLegacySubscriptions } from './backfill';
import { readZPayCredentials } from './config';
import { pruneEvents } from './events';
import { expireOrder, listDuePendingOrders, listQueryCandidates } from './orders';
import { ensureBillingSeed } from './plans';
import { getProviderFor } from './providers';
import { settleOrder } from './settle';
import { expireIfDue } from './subscriptions';
import { pruneUsage } from './usage';
import type { PaymentOrder } from './types';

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

export interface BeatSummary {
  expiredSubscriptions: number;
  expiredOrders: number;
  settledOrders: number;
  pruned: number;
}

function expireDueSubscriptions(now: number): number {
  const rows = queryAll<{ user_id: string }>(
    'SELECT user_id FROM subscriptions WHERE period_end IS NOT NULL AND period_end <= ? LIMIT ?',
    [now, SUBSCRIPTION_BATCH],
  );
  return rows.filter((row) => expireIfDue(row.user_id, now)).length;
}

async function paidAccordingToGateway(order: PaymentOrder): Promise<string | false> {
  if (order.provider !== 'zpay' || !readZPayCredentials()) return false;
  try {
    const state = await getProviderFor('zpay').queryOrder(order.outTradeNo);
    return state.paid && state.amountCents === order.amountCents ? (state.tradeNo ?? '') : false;
  } catch {
    return false;
  }
}

async function expireDueOrders(now: number): Promise<{ expired: number; settled: number }> {
  let expired = 0;
  let settled = 0;
  for (const order of listDuePendingOrders(now, EXPIRE_BATCH)) {
    const trade = await paidAccordingToGateway(order);
    if (trade !== false) {
      settleOrder(
        order.id,
        { source: 'maintenance', actor: 'system', tradeNo: trade || null },
        now,
      );
      settled += 1;
    } else if (expireOrder(order.id, now)) {
      expired += 1;
    }
  }
  return { expired, settled };
}

async function queryOpenOrders(now: number): Promise<number> {
  if (!readZPayCredentials()) return 0;
  let settled = 0;
  for (const order of listQueryCandidates(now, QUERY_BATCH)) {
    execute('UPDATE payment_orders SET last_queried_at = ? WHERE id = ?', [now, order.id]);
    const trade = await paidAccordingToGateway(order);
    if (trade === false) continue;
    const result = settleOrder(
      order.id,
      { source: 'maintenance', actor: 'system', tradeNo: trade || null },
      now,
    );
    if (!result.already) settled += 1;
  }
  return settled;
}

function pruneOld(now: number): number {
  const finished = execute(
    "DELETE FROM payment_orders WHERE status IN ('failed', 'cancelled', 'expired') AND created_at < ?",
    [now - FINISHED_ORDER_RETENTION_DAYS * DAY],
  ).changes;
  return pruneUsage(now) + pruneEvents(now) + finished;
}

async function guarded<T>(label: string, fallback: T, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    console.warn(`[billing] ${label} failed:`, error instanceof Error ? error.message : error);
    return fallback;
  }
}

/** One beat: expire subscriptions, expire / settle orders, fall back to active queries, prune. */
export async function runBillingBeat(now: number = Date.now()): Promise<BeatSummary> {
  const expiredSubscriptions = await guarded('subscription expiry', 0, () =>
    expireDueSubscriptions(now),
  );
  const orders = await guarded('order expiry', { expired: 0, settled: 0 }, () =>
    expireDueOrders(now),
  );
  const queried = await guarded('order status queries', 0, () => queryOpenOrders(now));
  const pruned = await guarded('retention', 0, () => pruneOld(now));
  return {
    expiredSubscriptions,
    expiredOrders: orders.expired,
    settledOrders: orders.settled + queried,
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
