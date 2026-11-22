import type { BadgeTone } from '@/components/ui/Badge';
import {
  ApiError,
  type ModelTier,
  type OrderAction,
  type OrderPayType,
  type OrderStatus,
  type OrderView,
  type PlanActions,
  type PlanCard,
  type PlanId,
  type SubscriptionSource,
  type SubscriptionState,
} from '@/components/console/api';
import { localizeApiError } from '@/components/console/api-error-copy';
import type { MessageKey, Translate } from '@/i18n/types';

/**
 * The pure decision tables of the member billing page: which word, which badge colour and
 * which action each state gets.
 *
 * Every table maps to dictionary *keys*, never to sentences, so the language is a render-time
 * concern and a table can be asserted without a translator. A `Record` over a closed union
 * means a state added to the contract without copy is a compile error, not a blank badge.
 */

/** Days left at or below which the page starts reminding the member. */
export const EXPIRY_REMINDER_DAYS = 7;
/** Days left at or below which the reminder turns into a warning. */
export const EXPIRY_WARNING_DAYS = 3;

/** What the status badge shows; `expiring` is derived, the server only says `active`. */
export type DisplayStatus = 'active' | 'free' | 'expiring' | 'expired';

export const STATUS_KEYS: Readonly<Record<DisplayStatus, MessageKey>> = {
  active: 'billing.status.active',
  free: 'billing.status.free',
  expiring: 'billing.status.expiring',
  expired: 'billing.status.expired',
};

export const STATUS_TONES: Readonly<Record<DisplayStatus, BadgeTone>> = {
  active: 'success',
  free: 'neutral',
  expiring: 'warning',
  expired: 'danger',
};

/** Fold the server status and the days left into the badge state. */
export function displayStatusOf(subscription: SubscriptionState): DisplayStatus {
  if (subscription.status !== 'active') return subscription.status;
  const left = subscription.daysLeft;
  return subscription.periodEnd !== null && left !== null && left <= EXPIRY_REMINDER_DAYS
    ? 'expiring'
    : 'active';
}

export const ORDER_STATUS_KEYS: Readonly<Record<OrderStatus, MessageKey>> = {
  pending: 'billing.orderStatus.pending',
  paid: 'billing.orderStatus.paid',
  failed: 'billing.orderStatus.failed',
  cancelled: 'billing.orderStatus.cancelled',
  expired: 'billing.orderStatus.expired',
  refunded: 'billing.orderStatus.refunded',
};

export const ORDER_STATUS_TONES: Readonly<Record<OrderStatus, BadgeTone>> = {
  pending: 'info',
  paid: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
  refunded: 'warning',
};

/** The badge a member sees for one order: a paid order nobody delivered is not "paid". */
export function orderBadgeOf(order: OrderView): { key: MessageKey; tone: BadgeTone } {
  if (order.status === 'paid' && order.delivery === 'pending_review') {
    return { key: 'billing.orders.paidPending', tone: 'warning' };
  }
  return { key: ORDER_STATUS_KEYS[order.status], tone: ORDER_STATUS_TONES[order.status] };
}

/** Only money that really moved has a receipt. */
export function hasReceipt(order: OrderView): boolean {
  return order.status === 'paid' || order.status === 'refunded';
}

/** A closed real-payment order may still receive money: the row says it will be picked up. */
export function showsLatePaymentHint(order: OrderView): boolean {
  return order.provider === 'zpay' && (order.status === 'expired' || order.status === 'cancelled');
}

export const PAY_TYPE_KEYS: Readonly<Record<OrderPayType, MessageKey>> = {
  mock: 'billing.payType.mock',
  alipay: 'billing.payType.alipay',
  wxpay: 'billing.payType.wxpay',
};

export const TIER_KEYS: Readonly<Record<ModelTier, MessageKey>> = {
  basic: 'billing.tier.basic',
  standard: 'billing.tier.standard',
  premium: 'billing.tier.premium',
};

/** Button wording follows the quote's action: buy, renew or upgrade. */
export const ACTION_KEYS: Readonly<Record<OrderAction, MessageKey>> = {
  new: 'billing.cta.buy',
  renew: 'billing.cta.renew',
  upgrade: 'billing.cta.upgrade',
};

/** The line above the countdown; `null` when nothing needs saying. */
export type ExpiryReminder = { days: number; tone: 'info' | 'warning' } | null;

/**
 * The expiry reminder for a subscription: within 7 days an info bar, within 3 a warning.
 * A subscription that never expires, or is not active, has none.
 */
export function reminderOf(subscription: SubscriptionState): ExpiryReminder {
  if (subscription.status !== 'active' || subscription.periodEnd === null) return null;
  const days = subscription.daysLeft;
  if (days === null || days > EXPIRY_REMINDER_DAYS) return null;
  return { days, tone: days <= EXPIRY_WARNING_DAYS ? 'warning' : 'info' };
}

/** What a plan card offers the member. */
export type PlanCta =
  | { kind: 'current'; canRenew: boolean }
  | { kind: 'buy' }
  | { kind: 'upgrade' }
  | { kind: 'blocked'; reason: 'downgrade' }
  | { kind: 'unavailable' };

export interface PlanCtaContext {
  currentPlanId: PlanId;
  currentPriceCents: number;
  actions: PlanActions;
}

/**
 * Decide the button of one catalog card (spec 9.1).
 *
 * The server's own lists (`canUpgradeTo`, `downgradeBlocked`) win, because they know about
 * permanent grants and price ties. Only a plan neither list mentions falls back to comparing
 * prices, so a half-filled answer can never turn a downgrade into a purchase button.
 */
export function resolvePlanCta(plan: PlanCard, context: PlanCtaContext): PlanCta {
  const { currentPlanId, actions } = context;
  if (plan.id === currentPlanId) {
    return { kind: 'current', canRenew: actions.canRenew && plan.purchasable };
  }
  const isOnPaidPlan = currentPlanId !== 'free';
  if (!plan.purchasable) {
    return isOnPaidPlan && plan.id === 'free'
      ? { kind: 'blocked', reason: 'downgrade' }
      : { kind: 'unavailable' };
  }
  if (actions.canUpgradeTo.includes(plan.id)) return { kind: 'upgrade' };
  if (actions.downgradeBlocked.includes(plan.id)) return { kind: 'blocked', reason: 'downgrade' };
  if (!isOnPaidPlan) return { kind: 'buy' };
  return plan.priceCents > context.currentPriceCents
    ? { kind: 'upgrade' }
    : { kind: 'blocked', reason: 'downgrade' };
}

/** Which buttons an order row in the member's history gets. */
export interface OrderRowActions {
  canContinue: boolean;
  canCancel: boolean;
}

/**
 * A pending order can be paid on until it expires and cancelled at any point while pending;
 * every other status is history.
 */
export function orderRowActions(order: OrderView, now: number): OrderRowActions {
  if (order.status !== 'pending') return { canContinue: false, canCancel: false };
  return { canContinue: order.expiresAt > now, canCancel: true };
}

/** Stable `error.code` values of the billing API (spec appendix D) -> dictionary key. */
export const ERROR_CODE_KEYS: Readonly<Record<string, MessageKey>> = {
  invalid_plan: 'billing.error.invalidPlan',
  invalid_periods: 'billing.error.invalidPeriods',
  invalid_pay_type: 'billing.error.invalidPayType',
  downgrade_not_allowed: 'billing.error.downgradeNotAllowed',
  permanent_grant_no_renew: 'billing.error.permanentGrantNoRenew',
  plan_not_purchasable: 'billing.error.planNotPurchasable',
  order_rate_limited: 'billing.error.orderRateLimited',
  payment_gateway_unavailable: 'billing.error.paymentGatewayUnavailable',
  billing_not_configured: 'billing.error.billingNotConfigured',
  confirmation_required: 'billing.error.confirmationRequired',
  key_in_use: 'billing.error.keyInUse',
  admin_not_billable: 'billing.error.adminNotBillable',
  nothing_to_cancel: 'billing.error.nothingToCancel',
  order_not_cancellable: 'billing.error.orderNotCancellable',
  not_a_mock_order: 'billing.error.notAMockOrder',
  mock_mode_off: 'billing.error.mockModeOff',
  order_not_pending: 'billing.error.orderNotPending',
  not_a_zpay_order: 'billing.error.notAZpayOrder',
  order_not_refundable: 'billing.error.orderNotRefundable',
  subscription_exists: 'billing.error.subscriptionExists',
  no_subscription: 'billing.error.noSubscription',
  free_plan_immutable_field: 'billing.error.freePlanImmutableField',
  order_superseded: 'billing.error.orderSuperseded',
  order_not_pending_attention: 'billing.error.orderNotPendingAttention',
};

/**
 * The sentence a person reads for a failed billing call.
 *
 * A known `error.code` gets its own wording (the API's English is a machine contract and may
 * carry parameters); anything else falls back to the transport message, with the two
 * session/permission sentences translated.
 */
export function describeBillingError(t: Translate, error: unknown): string {
  if (error instanceof ApiError) {
    const key = error.code === null ? undefined : ERROR_CODE_KEYS[error.code];
    if (key !== undefined) return t(key);
    return localizeApiError(t, error.message);
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return t('billing.error.generic');
}

/** The default name of each plan, for places that only know the id (tables, badges, filters). */
export const PLAN_KEYS: Readonly<Record<PlanId, MessageKey>> = {
  free: 'billing.plan.free',
  basic: 'billing.plan.basic',
  advanced: 'billing.plan.advanced',
  enterprise: 'billing.plan.enterprise',
};

export const PLAN_TONES: Readonly<Record<PlanId, BadgeTone>> = {
  free: 'neutral',
  basic: 'info',
  advanced: 'brand',
  enterprise: 'brand',
};

/** Where a subscription came from: bought, granted by an administrator, or carried over. */
export const SOURCE_KEYS: Readonly<Record<SubscriptionSource, MessageKey>> = {
  purchase: 'billing.admin.source.purchase',
  admin: 'billing.admin.source.admin',
  legacy: 'billing.admin.source.legacy',
};
