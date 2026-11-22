import { readSetting, writeSetting } from '@/lib/settings';
import { scrubSecrets } from './redact';

/**
 * Payment channel health signals (spec 15.3 W2-6): when the last callback arrived and when the
 * gateway last answered or failed. Plain `settings` rows (no secrets, no new table).
 *
 * "Gateway ok" means the gateway was reachable and answered with parseable JSON. It does NOT
 * mean the merchant credentials are valid: ZPay answers a wrong key with HTTP 200 and a business
 * error. Credential validity is only ever judged by the settings page's "test connection".
 *
 * Writes never throw, and are throttled so a busy checkout cannot amplify into database writes.
 */

export const HEALTH_KEYS = {
  lastNotifyAt: 'billing.health.last_notify_at',
  lastGatewayOkAt: 'billing.health.last_gateway_ok_at',
  lastGatewayFailAt: 'billing.health.last_gateway_fail_at',
  lastGatewayFailReason: 'billing.health.last_gateway_fail_reason',
} as const;

export const HEALTH_WRITE_INTERVAL_MS = 60_000;
const REASON_MAX = 120;

export interface PaymentHealth {
  lastNotifyAt: number | null;
  lastGatewayOkAt: number | null;
  lastGatewayFailAt: number | null;
  lastGatewayFailReason: string | null;
}

type GatewayState = 'ok' | 'fail';

let lastState: GatewayState | null = null;
const lastWrite = new Map<string, number>();

/** Test hook: forget what this process last persisted. */
export function resetHealthThrottleForTests(): void {
  lastState = null;
  lastWrite.clear();
}

function dueFor(key: string, now: number): boolean {
  return now - (lastWrite.get(key) ?? Number.NEGATIVE_INFINITY) >= HEALTH_WRITE_INTERVAL_MS;
}

function persist(key: string, value: string, now: number): void {
  writeSetting(key, value);
  lastWrite.set(key, now);
}

/**
 * Note one gateway outcome. A flip (ok to fail or back) is written at once so a card never
 * keeps showing a stale warning; a repeat of the same state is written at most once a minute.
 */
export function recordGateway(
  state: GatewayState,
  reason?: string,
  now: number = Date.now(),
): void {
  const key = state === 'ok' ? HEALTH_KEYS.lastGatewayOkAt : HEALTH_KEYS.lastGatewayFailAt;
  if (state === lastState && !dueFor(key, now)) return;
  try {
    persist(key, String(now), now);
    if (state === 'fail') {
      writeSetting(
        HEALTH_KEYS.lastGatewayFailReason,
        scrubSecrets(reason ?? 'unknown').slice(0, REASON_MAX),
      );
    }
    lastState = state;
  } catch (error) {
    console.warn(
      '[billing] unable to record gateway health:',
      error instanceof Error ? error.message : error,
    );
  }
}

/** Note a verified callback (call this only after the signature check passed). */
export function recordNotify(now: number = Date.now()): void {
  if (!dueFor(HEALTH_KEYS.lastNotifyAt, now)) return;
  try {
    persist(HEALTH_KEYS.lastNotifyAt, String(now), now);
  } catch (error) {
    console.warn(
      '[billing] unable to record callback time:',
      error instanceof Error ? error.message : error,
    );
  }
}

function readTime(key: string): number | null {
  const value = Number(readSetting(key));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function readPaymentHealth(): PaymentHealth {
  return {
    lastNotifyAt: readTime(HEALTH_KEYS.lastNotifyAt),
    lastGatewayOkAt: readTime(HEALTH_KEYS.lastGatewayOkAt),
    lastGatewayFailAt: readTime(HEALTH_KEYS.lastGatewayFailAt),
    lastGatewayFailReason: readSetting(HEALTH_KEYS.lastGatewayFailReason),
  };
}
