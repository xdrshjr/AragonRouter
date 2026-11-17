import { execute, queryAll, queryOne } from '@/lib/db';
import { getPoolAlertsMode } from '@/lib/env';
import { SYSTEM_ACTORS, appendCredentialEvent } from '@/lib/provider-credentials/events';
import { readAllPoolHealth } from '@/lib/provider-credentials/pool-health';
import { deleteSetting, readSetting, writeSetting } from '@/lib/settings';
import type { PoolLevel } from '@/lib/types';
import { redactSecrets } from '@/lib/upstream';
import { readWebhook, type StoredWebhook } from './webhook-config';
import { deliverWebhook, type WebhookPayload } from './webhook-delivery';
import {
  ALERTS_PER_BEAT,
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
import {
  evaluateCapabilityLevels,
  resetCapabilityAlertStateForTests,
} from './capability-evaluator';

export { ALERTS_PER_BEAT, ALERT_MAX_FAILURES, ALERT_MIN_GAP_MS, ALERT_RETRY_DELAYS_MS };
export type { EvaluateOptions };

export const AUTO_DISABLED_CURSOR_KEY = 'alerts.cursor.auto_disabled';
const LABELS_MAX = 10;
const GUARD_KEY = Symbol.for('aragon.alertEvaluator');
const ATTEMPTS_KEY = Symbol.for('aragon.alertAttempts');

interface ProviderRow {
  id: string;
  name: string;
  alert_level: AlertLevel;
  alert_notified_at: number | null;
  alert_failures: number;
}

/** Per-process memory of the last failed attempt per provider: where its retry clock stands. */
interface Attempt {
  at: number;
  level: AlertLevel;
}

function bookPoolEvent(
  providerId: string,
  kind: 'alert_sent' | 'alert_failed',
  detail: string,
  now: number,
): void {
  appendCredentialEvent({
    providerId,
    credentialId: '',
    label: '',
    kind,
    actor: SYSTEM_ACTORS.alerts,
    detail,
    now,
  });
}

/* ------------------------------------------------------------------ levels */

/*
 * The state machine below (resetFailures / retryNotDue / isDue / notifyLevelChange) names the
 * `providers` table in every statement. `capability-evaluator.ts` holds the counterpart for
 * the media upstreams; a change to the rules here belongs there too, and the scenario table in
 * tests/unit/alerts/capability-evaluator.test.ts drives both to catch a drift.
 */

function resetFailures(providerId: string): void {
  execute('UPDATE providers SET alert_failures = 0 WHERE id = ?', [providerId]);
}

function retryNotDue(row: ProviderRow, level: AlertLevel, now: number): boolean {
  const attempts = globalSlot(ATTEMPTS_KEY, () => new Map<string, Attempt>());
  const last = attempts.get(row.id);
  if (row.alert_failures === 0) return false;
  if (!last) {
    // After a restart the failure streak is remembered but not its clock or level: start over.
    if (row.alert_failures >= ALERT_MAX_FAILURES) {
      resetFailures(row.id);
    }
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

function isDue(row: ProviderRow, level: AlertLevel, now: number): boolean {
  if (row.alert_level === level) {
    // Back at the level that was last notified: an old failure streak no longer matters.
    if (row.alert_failures > 0) resetFailures(row.id);
    return false;
  }
  const last = row.alert_notified_at;
  const suppressed = last !== null && now - last < ALERT_MIN_GAP_MS;
  return !suppressed && !retryNotDue(row, level, now);
}

async function notifyLevelChange(
  webhook: StoredWebhook,
  row: ProviderRow,
  pool: { level: PoolLevel; usable: number; enabled: number },
  options: EvaluateOptions,
): Promise<boolean> {
  const level = toAlertLevel(pool.level);
  const event = eventFor(level);
  const now = options.now ?? Date.now();
  if (!webhook.events.includes(event)) {
    execute('UPDATE providers SET alert_level = ?, alert_failures = 0 WHERE id = ?', [
      level,
      row.id,
    ]);
    return false;
  }
  const name = safeName(row.name);
  const payload: WebhookPayload = {
    id: newEventId(),
    event,
    createdAt: new Date(now).toISOString(),
    provider: { id: row.id, name },
    pool: { enabled: pool.enabled, usable: pool.usable, level },
    text: levelText(level, name, pool.usable, pool.enabled),
  };
  const result = await deliverWebhook(webhook, payload, options);
  bookDelivery(event, result, now);
  if (result.ok) {
    execute(
      `UPDATE providers SET alert_level = ?, alert_notified_at = ?, alert_failures = 0
        WHERE id = ?`,
      [level, now, row.id],
    );
    globalSlot(ATTEMPTS_KEY, () => new Map<string, Attempt>()).delete(row.id);
    bookPoolEvent(row.id, 'alert_sent', `${event} HTTP ${result.status}`, now);
    return true;
  }
  const failures = row.alert_failures + 1;
  execute('UPDATE providers SET alert_failures = ? WHERE id = ?', [failures, row.id]);
  globalSlot(ATTEMPTS_KEY, () => new Map<string, Attempt>()).set(row.id, { at: now, level });
  if (failures >= ALERT_MAX_FAILURES) {
    bookPoolEvent(row.id, 'alert_failed', `${event} gave up: ${result.reason ?? 'unknown'}`, now);
  }
  return true;
}

function enabledProviders(): ProviderRow[] {
  return queryAll<ProviderRow>(
    `SELECT id, name, alert_level, alert_notified_at, alert_failures FROM providers
      WHERE enabled = 1
      ORDER BY COALESCE(alert_notified_at, 0) ASC, id ASC`,
  );
}

async function evaluateLevels(
  webhook: StoredWebhook,
  options: EvaluateOptions,
  budget: { left: number },
): Promise<void> {
  const now = options.now ?? Date.now();
  const health = readAllPoolHealth(now);
  for (const row of enabledProviders()) {
    if (budget.left <= 0) return;
    const pool = health.get(row.id);
    if (!pool || !isDue(row, toAlertLevel(pool.level), now)) continue;
    if (await notifyLevelChange(webhook, row, pool, options)) budget.left -= 1;
  }
}

/* ------------------------------------------------------------ auto-disabled */

interface AutoDisabledRow {
  rowid: number;
  provider_id: string;
  label: string;
}

const maxEventRowid = (): number =>
  Number(queryOne<{ top: number | null }>(
    "SELECT MAX(rowid) AS top FROM credential_events WHERE kind = 'auto_disabled'",
  )?.top ?? 0);

function groupByProvider(rows: AutoDisabledRow[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const row of rows) {
    const labels = grouped.get(row.provider_id) ?? [];
    labels.push(row.label);
    grouped.set(row.provider_id, labels);
  }
  return grouped;
}

function autoDisabledPayload(providerId: string, labels: string[], now: number): WebhookPayload {
  const name = safeName(
    queryOne<{ name: string }>('SELECT name FROM providers WHERE id = ?', [providerId])?.name ?? '',
  );
  const shown = labels.slice(0, LABELS_MAX).map((label) => safeName(label));
  const more = labels.length > LABELS_MAX ? [`+${labels.length - LABELS_MAX} more`] : [];
  return {
    id: newEventId(),
    event: 'credential.auto_disabled',
    createdAt: new Date(now).toISOString(),
    provider: { id: providerId, name },
    pool: { disabled: labels.length, labels: [...shown, ...more] },
    text: `[AragonRouter] ${name}: patrol auto-disabled ${labels.length} key(s).`,
  };
}

/**
 * Report keys the patrol switched off since the last report. The cursor (highest event
 * rowid handled) only moves after everything up to it was delivered, so a failed delivery
 * is simply retried on the next beat with the same batch.
 */
async function drainAutoDisabled(
  webhook: StoredWebhook,
  options: EvaluateOptions,
  budget: { left: number },
): Promise<void> {
  const now = options.now ?? Date.now();
  const cursorText = readSetting(AUTO_DISABLED_CURSOR_KEY);
  if (cursorText === null) {
    writeSetting(AUTO_DISABLED_CURSOR_KEY, String(maxEventRowid()));
    return;
  }
  const cursor = Number(cursorText) || 0;
  const rows = queryAll<AutoDisabledRow>(
    `SELECT rowid, provider_id, label FROM credential_events
      WHERE kind = 'auto_disabled' AND rowid > ? ORDER BY rowid ASC LIMIT 500`,
    [cursor],
  );
  if (rows.length === 0) return;
  const top = Math.max(...rows.map((row) => Number(row.rowid)));
  if (!webhook.events.includes('credential.auto_disabled')) {
    writeSetting(AUTO_DISABLED_CURSOR_KEY, String(top));
    return;
  }
  const grouped = groupByProvider(rows);
  if (grouped.size > budget.left) return;
  for (const [providerId, labels] of grouped) {
    const payload = autoDisabledPayload(providerId, labels, now);
    const result = await deliverWebhook(webhook, payload, options);
    budget.left -= 1;
    bookDelivery(payload.event, result, now);
    if (!result.ok) return;
    bookPoolEvent(providerId, 'alert_sent', `${payload.event} HTTP ${result.status}`, now);
  }
  writeSetting(AUTO_DISABLED_CURSOR_KEY, String(top));
}

/**
 * The media pools' pass, fenced off: a failure there (a busy database, say) is logged and must
 * not skip the auto-disabled notices of the LLM keys that come after it in the same beat.
 */
async function evaluateMediaLevelsIsolated(
  webhook: StoredWebhook,
  options: EvaluateOptions,
  budget: { left: number },
): Promise<void> {
  try {
    await evaluateCapabilityLevels(webhook, options, budget);
  } catch (error) {
    console.error('[alerts] media pool evaluation failed:', redactSecrets(String(error), []));
  }
}

/**
 * One alert pass, driven by the patrol heartbeat but independent of it: it has its own
 * in-flight guard (a slow receiver never delays a patrol round), starts at most
 * {@link ALERTS_PER_BEAT} deliveries and swallows its own errors. With no webhook
 * configured it returns before reading any provider.
 */
export async function evaluateAlerts(options: EvaluateOptions = {}): Promise<void> {
  if (getPoolAlertsMode() === 'off') return;
  const guard = globalSlot(GUARD_KEY, () => ({ busy: false }));
  if (guard.busy) return;
  guard.busy = true;
  try {
    const webhook = readWebhook();
    if (!webhook) return;
    const budget = { left: ALERTS_PER_BEAT };
    await evaluateLevels(webhook, options, budget);
    await evaluateMediaLevelsIsolated(webhook, options, budget);
    if (budget.left > 0) await drainAutoDisabled(webhook, options, budget);
  } catch (error) {
    console.error('[alerts] evaluation failed:', redactSecrets(String(error), []));
  } finally {
    guard.busy = false;
  }
}

/**
 * Test hook: forget retry clocks (this evaluator's and the media one's), the in-flight flag
 * and the auto-disabled cursor.
 */
export function resetAlertStateForTests(): void {
  resetCapabilityAlertStateForTests();
  globalSlot(ATTEMPTS_KEY, () => new Map<string, Attempt>()).clear();
  globalSlot(GUARD_KEY, () => ({ busy: false })).busy = false;
  deleteSetting(AUTO_DISABLED_CURSOR_KEY);
}
