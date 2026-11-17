/**
 * Proactive pool alerts for the media capability plane (spec §16 W3-3).
 *
 * This is the counterpart of `evaluator.ts` for `capability_providers`: the same state
 * machine (level change -> flap suppression -> retry back-off -> give up), copied rather than
 * shared because every statement of it names its table and the LLM path must not change for
 * the sake of this one. A rule changed in one file belongs in the other; the scenario table
 * in `tests/unit/alerts/capability-evaluator.test.ts` runs both and fails when they drift.
 * Its retry clock is a map of its own, so an upstream id can never collide with a provider id.
 *
 * It runs inside `evaluateAlerts`, which owns the in-flight guard, the `POOL_ALERTS` switch,
 * the webhook lookup and the per-beat delivery budget this evaluator spends from.
 */

import { execute, queryAll } from '@/lib/db';
import { CAPABILITY_SYSTEM_ACTORS, appendCapabilityEvent } from '@/lib/media/credentials/events';
import {
  emptyPoolCounts,
  summarizePools,
  type CapabilityPoolCounts,
} from '@/lib/media/credentials/repository';
import { poolLevel } from '@/lib/provider-credentials/pool-health';
import type { PoolAlert, PoolLevel } from '@/lib/types';
import {
  ALERT_MAX_FAILURES,
  ALERT_MIN_GAP_MS,
  ALERT_RETRY_DELAYS_MS,
  bookDelivery,
  eventFor,
  globalSlot,
  levelText,
  newEventId,
  safeName,
  toAlertLevel,
  type AlertLevel,
  type EvaluateOptions,
} from './common';
import type { StoredWebhook } from './webhook-config';
import { deliverWebhook, type WebhookPayload } from './webhook-delivery';

const ATTEMPTS_KEY = Symbol.for('aragon.capabilityAlertAttempts');

interface UpstreamRow {
  id: string;
  capability_id: string;
  name: string;
  alert_level: AlertLevel;
  alert_notified_at: number | null;
  alert_failures: number;
}

/** Per-process memory of the last failed attempt per upstream: where its retry clock stands. */
interface Attempt {
  at: number;
  level: AlertLevel;
}

interface PoolReading {
  enabled: number;
  usable: number;
  level: PoolLevel;
}

const attemptClock = (): Map<string, Attempt> =>
  globalSlot(ATTEMPTS_KEY, () => new Map<string, Attempt>());

/**
 * The level of one upstream's pool.
 *
 * `usable` is every serviceable key that is not persistently bad (`invalid` / `exhausted`),
 * so a key cooling down after a 429 still counts. That differs from the LLM pools, which
 * leave out every cooling key, and on purpose: the presets ship as single-key pools, a 429
 * heals itself, and counting it as down would make each rate limit a `depleted` followed by
 * a `recovered` and teach the operator to ignore the webhook. A persistently bad key whose
 * cooldown is over is still bad until one real call succeeds, so it stays out.
 */
function readPool(counts: CapabilityPoolCounts): PoolReading {
  const usable = counts.serviceable - counts.downCooling - counts.awaitingRecheck;
  return { enabled: counts.enabled, usable, level: poolLevel({ enabled: counts.enabled, usable }) };
}

/** Enabled upstreams of enabled capabilities: what an operator has not switched off. */
const LIVE_UPSTREAMS_SQL = `
  FROM capability_providers p JOIN capabilities c ON c.id = p.capability_id
 WHERE p.enabled = 1 AND c.enabled = 1`;

function bookUpstreamEvent(
  row: UpstreamRow,
  kind: 'alert_sent' | 'alert_failed',
  detail: string,
  now: number,
): void {
  appendCapabilityEvent({
    capabilityId: row.capability_id,
    providerId: row.id,
    kind,
    actor: CAPABILITY_SYSTEM_ACTORS.alerts,
    detail,
    now,
  });
}

/* ------------------------------------------------------------------ levels */

function resetFailures(upstreamId: string): void {
  execute('UPDATE capability_providers SET alert_failures = 0 WHERE id = ?', [upstreamId]);
}

function isRetryPending(row: UpstreamRow, level: AlertLevel, now: number): boolean {
  const attempts = attemptClock();
  const last = attempts.get(row.id);
  if (row.alert_failures === 0) return false;
  if (!last) {
    // After a restart the failure streak is remembered but not its clock or level: start over.
    if (row.alert_failures >= ALERT_MAX_FAILURES) resetFailures(row.id);
    return false;
  }
  if (last.level !== level) {
    resetFailures(row.id);
    attempts.delete(row.id);
    return false;
  }
  if (row.alert_failures >= ALERT_MAX_FAILURES) return true;
  const wait = ALERT_RETRY_DELAYS_MS[row.alert_failures - 1] ?? ALERT_RETRY_DELAYS_MS[0] ?? 0;
  return now - last.at < wait;
}

function isDue(row: UpstreamRow, level: AlertLevel, now: number): boolean {
  if (row.alert_level === level) {
    // Back at the level that was last notified: an old failure streak no longer matters.
    if (row.alert_failures > 0) resetFailures(row.id);
    return false;
  }
  const last = row.alert_notified_at;
  const isSuppressed = last !== null && now - last < ALERT_MIN_GAP_MS;
  return !isSuppressed && !isRetryPending(row, level, now);
}

function payloadFor(
  row: UpstreamRow,
  pool: PoolReading,
  level: AlertLevel,
  now: number,
): WebhookPayload {
  const name = safeName(row.name);
  return {
    id: newEventId(),
    event: eventFor(level),
    createdAt: new Date(now).toISOString(),
    provider: { id: row.id, name },
    capability: row.capability_id,
    pool: { enabled: pool.enabled, usable: pool.usable, level },
    text: levelText(level, `${name} (${row.capability_id})`, pool.usable, pool.enabled),
  };
}

/** True when a delivery was attempted (it spends budget whether or not it got through). */
async function notifyLevelChange(
  webhook: StoredWebhook,
  row: UpstreamRow,
  pool: PoolReading,
  options: EvaluateOptions,
): Promise<boolean> {
  const level = toAlertLevel(pool.level);
  const event = eventFor(level);
  const now = options.now ?? Date.now();
  if (!webhook.events.includes(event)) {
    execute('UPDATE capability_providers SET alert_level = ?, alert_failures = 0 WHERE id = ?', [
      level,
      row.id,
    ]);
    return false;
  }
  const result = await deliverWebhook(webhook, payloadFor(row, pool, level, now), options);
  bookDelivery(event, result, now);
  if (result.ok) {
    execute(
      `UPDATE capability_providers SET alert_level = ?, alert_notified_at = ?, alert_failures = 0
        WHERE id = ?`,
      [level, now, row.id],
    );
    attemptClock().delete(row.id);
    bookUpstreamEvent(row, 'alert_sent', `${event} HTTP ${result.status}`, now);
    return true;
  }
  const failures = row.alert_failures + 1;
  execute('UPDATE capability_providers SET alert_failures = ? WHERE id = ?', [failures, row.id]);
  attemptClock().set(row.id, { at: now, level });
  if (failures >= ALERT_MAX_FAILURES) {
    bookUpstreamEvent(row, 'alert_failed', `${event} gave up: ${result.reason ?? 'unknown'}`, now);
  }
  return true;
}

/**
 * Notify the webhook of every media pool whose level changed, as far as the beat's shared
 * `budget` allows. The rows nobody has notified for longest go first, so a busy beat cannot
 * starve the same upstream twice. A pool with no key at all reads as `empty`, which is
 * silent: it is a configuration state, and a pool that became empty is reported as recovered.
 */
export async function evaluateCapabilityLevels(
  webhook: StoredWebhook,
  options: EvaluateOptions,
  budget: { left: number },
): Promise<void> {
  if (budget.left <= 0) return;
  const now = options.now ?? Date.now();
  const pools = summarizePools(now);
  const rows = queryAll<UpstreamRow>(
    `SELECT p.id, p.capability_id, p.name, p.alert_level, p.alert_notified_at, p.alert_failures
      ${LIVE_UPSTREAMS_SQL}
      ORDER BY COALESCE(p.alert_notified_at, 0) ASC, p.id ASC`,
  );
  for (const row of rows) {
    if (budget.left <= 0) return;
    const pool = readPool(pools.get(row.id) ?? emptyPoolCounts());
    if (!isDue(row, toAlertLevel(pool.level), now)) continue;
    if (await notifyLevelChange(webhook, row, pool, options)) budget.left -= 1;
  }
}

/**
 * Media pools that need the operator now: `low` or `depleted`, for enabled upstreams of
 * enabled capabilities only. It reads the pools directly and needs no webhook, so the
 * overview banner shows them whether or not anyone is subscribed.
 */
export function listCapabilityPoolAlerts(now: number = Date.now()): PoolAlert[] {
  const pools = summarizePools(now);
  const rows = queryAll<Pick<UpstreamRow, 'id' | 'capability_id' | 'name'>>(
    `SELECT p.id, p.capability_id, p.name ${LIVE_UPSTREAMS_SQL}
      ORDER BY p.created_at ASC, p.id ASC`,
  );
  const alerts: PoolAlert[] = [];
  for (const row of rows) {
    const pool = readPool(pools.get(row.id) ?? emptyPoolCounts());
    if (pool.level !== 'low' && pool.level !== 'depleted') continue;
    alerts.push({
      providerId: row.id,
      name: row.name,
      level: pool.level,
      usable: pool.usable,
      enabled: pool.enabled,
      capabilityId: row.capability_id,
    });
  }
  return alerts;
}

/** Test hook: forget the retry clock. */
export function resetCapabilityAlertStateForTests(): void {
  attemptClock().clear();
}
