import type { BadgeTone } from '@/components/ui/Badge';
import type { BillingEventKind, BillingEventView } from '@/components/console/api';
import type { MessageKey, Translate } from '@/i18n/types';

/**
 * Words and tints for the audit timeline. A `Record` over the closed list of event kinds means
 * a kind added to the contract without copy is a compile error; a kind a *newer server* sends
 * that this console does not know falls back to its raw name instead of a blank badge.
 */
export const EVENT_KIND_KEYS: Readonly<Record<BillingEventKind, MessageKey>> = {
  activated: 'billing.event.activated',
  renewed: 'billing.event.renewed',
  upgraded: 'billing.event.upgraded',
  canceled: 'billing.event.canceled',
  expired: 'billing.event.expired',
  admin_grant: 'billing.event.adminGrant',
  admin_update: 'billing.event.adminUpdate',
  admin_revoke: 'billing.event.adminRevoke',
  order_created: 'billing.event.orderCreated',
  order_paid: 'billing.event.orderPaid',
  order_failed: 'billing.event.orderFailed',
  order_cancelled: 'billing.event.orderCancelled',
  order_expired: 'billing.event.orderExpired',
  order_refunded: 'billing.event.orderRefunded',
  amount_mismatch: 'billing.event.amountMismatch',
  plan_updated: 'billing.event.planUpdated',
  config_updated: 'billing.event.configUpdated',
  mode_changed: 'billing.event.modeChanged',
  tier_manual_override: 'billing.event.tierManualOverride',
  legacy_backfill: 'billing.event.legacyBackfill',
  fulfillment_drift: 'billing.event.fulfillmentDrift',
  fulfillment_skipped: 'billing.event.fulfillmentSkipped',
  fulfillment_resolved: 'billing.event.fulfillmentResolved',
  admin_export: 'billing.event.adminExport',
};

/** Kinds that need an administrator's eye: money moved but the subscription did not follow. */
const ATTENTION_KINDS: ReadonlySet<string> = new Set([
  'amount_mismatch',
  'fulfillment_skipped',
  'fulfillment_drift',
  'tier_manual_override',
]);

const NEGATIVE_KINDS: ReadonlySet<string> = new Set([
  'canceled',
  'expired',
  'admin_revoke',
  'order_failed',
  'order_cancelled',
  'order_expired',
  'order_refunded',
]);

export function eventTone(kind: string): BadgeTone {
  if (ATTENTION_KINDS.has(kind)) return 'danger';
  if (NEGATIVE_KINDS.has(kind)) return 'neutral';
  if (kind.startsWith('admin_') || kind.endsWith('_updated') || kind === 'mode_changed') {
    return 'info';
  }
  return 'success';
}

/** The label of an event kind, or its raw name when this console does not know it. */
export function eventKindLabel(t: Translate, kind: string): string {
  const key = (EVENT_KIND_KEYS as Readonly<Record<string, MessageKey | undefined>>)[kind];
  return key === undefined ? kind : t(key);
}

/**
 * Orders that were paid but never given out (`fulfillment_skipped`) and not yet marked as
 * handled (`fulfillment_resolved`), newest first. The drawer offers "mark as handled" for them.
 */
export function unresolvedOrderIds(events: readonly BillingEventView[]): string[] {
  const resolved = new Set(
    events.filter((event) => event.kind === 'fulfillment_resolved').map((event) => event.orderId),
  );
  const ids: string[] = [];
  for (const event of events) {
    const { orderId } = event;
    if (event.kind !== 'fulfillment_skipped' || orderId === null) continue;
    if (!resolved.has(orderId) && !ids.includes(orderId)) ids.push(orderId);
  }
  return ids;
}
