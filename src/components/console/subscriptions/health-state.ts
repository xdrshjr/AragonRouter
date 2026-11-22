import type { BillingOverview } from '@/components/console/api';

/**
 * What the "payment channel" card says, decided on the overview alone (spec 15.3 W2-6).
 *
 * "Gateway reachable" means ZPay answered with parseable JSON. It is deliberately not "payment
 * OK": a wrong merchant key still answers HTTP 200, and only the settings page's "test
 * connection" can judge credentials.
 */

export type GatewayState = 'unknown' | 'reachable' | 'unreachable';

export interface PaymentHealthState {
  mode: 'mock' | 'zpay';
  gateway: GatewayState;
  /** When the state in `gateway` was last observed. */
  gatewayAt: number | null;
  failReason: string | null;
  lastNotifyAt: number | null;
  /** Real money was paid but ZPay has never called back: the notify URL is likely unreachable. */
  showNoCallbackHint: boolean;
  lateSettled7d: number;
}

export function gatewayStateOf(health: BillingOverview['health']): GatewayState {
  const { lastGatewayOkAt: ok, lastGatewayFailAt: fail } = health;
  if (fail !== null && (ok === null || fail > ok)) return 'unreachable';
  return ok === null ? 'unknown' : 'reachable';
}

export function paymentHealthState(overview: BillingOverview): PaymentHealthState {
  const { health } = overview;
  const gateway = gatewayStateOf(health);
  const mode = overview.mockModeOn ? 'mock' : 'zpay';
  return {
    mode,
    gateway,
    gatewayAt: gateway === 'unreachable' ? health.lastGatewayFailAt : health.lastGatewayOkAt,
    failReason: gateway === 'unreachable' ? health.lastGatewayFailReason : null,
    lastNotifyAt: health.lastNotifyAt,
    showNoCallbackHint:
      mode === 'zpay' && health.lastNotifyAt === null && overview.revenue30d.realCents > 0,
    lateSettled7d: health.lateSettled7d,
  };
}
