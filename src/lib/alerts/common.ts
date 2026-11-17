/**
 * What the two pool-alert evaluators share: the clock constants, the wording and the small
 * helpers around a delivery.
 *
 * The state machines themselves are NOT shared. `evaluator.ts` (LLM providers) and
 * `capability-evaluator.ts` (media upstreams) each carry their own copy because every
 * statement in them names its own table; sharing would mean touching the LLM path for the
 * sake of the media one. The `tests/unit/alerts/capability-evaluator.test.ts` scenario
 * table keeps the two copies in step. What lives here is pure or table-agnostic.
 */

import { randomToken } from '@/lib/crypto';
import { scrubKeyShaped } from '@/lib/provider-credentials/events';
import type { AlertWebhookEvent, PoolLevel } from '@/lib/types';
import { recordLastDelivery } from './webhook-config';
import type { DeliveryResult, WebhookTransport } from './webhook-delivery';

/** Two notifications for one provider are at least this far apart (flap suppression). */
export const ALERT_MIN_GAP_MS = 15 * 60_000;
/** Deliveries one heartbeat may start; the rest wait for the next beat. */
export const ALERTS_PER_BEAT = 3;
/** Consecutive failed deliveries after which a level is given up on. */
export const ALERT_MAX_FAILURES = 3;
/** Wait before retry n (index = failures so far - 1): 1, 5, then 15 minutes. */
export const ALERT_RETRY_DELAYS_MS: readonly number[] = [60_000, 5 * 60_000, 15 * 60_000];

/** The level a pool was last notified at; `empty` is stored as `ok`. */
export type AlertLevel = 'ok' | 'low' | 'depleted';

export interface EvaluateOptions {
  now?: number;
  transport?: WebhookTransport;
  allowPrivate?: boolean;
}

export function globalSlot<T>(key: symbol, create: () => T): T {
  const holder = globalThis as unknown as Record<symbol, T | undefined>;
  return (holder[key] ??= create());
}

export const toAlertLevel = (level: PoolLevel): AlertLevel =>
  level === 'low' || level === 'depleted' ? level : 'ok';

export function eventFor(level: AlertLevel): AlertWebhookEvent {
  if (level === 'ok') return 'pool.recovered';
  return level === 'low' ? 'pool.low' : 'pool.depleted';
}

export function levelText(
  level: AlertLevel,
  name: string,
  usable: number,
  enabled: number,
): string {
  const keys = `${usable} of ${enabled} keys usable`;
  if (level === 'ok') return `[AragonRouter] ${name} pool recovered: ${keys}.`;
  const state = level === 'low' ? 'is low' : 'is depleted';
  return `[AragonRouter] ${name} pool ${state}: ${keys}.`;
}

/** Admin-typed names and labels may hold a pasted key: scrub before they leave the box. */
export const safeName = (name: string): string => scrubKeyShaped(name).slice(0, 120);

export function newEventId(): string {
  return `evt_${randomToken(8)}`;
}

export function bookDelivery(event: string, result: DeliveryResult, now: number): void {
  recordLastDelivery({
    at: new Date(now).toISOString(),
    event,
    ok: result.ok,
    status: result.status,
    reason: result.reason,
  });
}
