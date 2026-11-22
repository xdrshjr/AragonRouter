import type { UserTier } from '@/lib/types';

/** The four fixed plan ids (PD-3): attributes are editable, the catalogue is not. */
export type PlanId = 'free' | 'basic' | 'advanced' | 'enterprise';

export const PLAN_IDS: readonly PlanId[] = ['free', 'basic', 'advanced', 'enterprise'] as const;

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

/** One row of `billing_plans`, camel-cased. Money is always integer cents. */
export interface BillingPlan {
  id: PlanId;
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  priceCents: number;
  periodDays: number;
  tier: UserTier;
  /** `0` = unlimited, for the four limits below. */
  monthlyRequestLimit: number;
  monthlyTokenLimit: number;
  rpmLimit: number;
  maxActiveKeys: number;
  /** Percentage of each media capability's default daily quota (100 = default). */
  mediaQuotaPct: number;
  highlight: boolean;
  enabled: boolean;
  isDefault: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export type SubscriptionSource = 'purchase' | 'admin' | 'legacy';

/** A paid (or admin-granted) subscription; a missing row means the free plan. */
export interface Subscription {
  userId: string;
  planId: PlanId;
  source: SubscriptionSource;
  periodStart: number;
  /** `null` = never expires (admin grant / legacy backfill). */
  periodEnd: number | null;
  pricePaidCents: number;
  lastOrderId: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
}

export type OrderStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded';
export type OrderAction = 'new' | 'renew' | 'upgrade';
export type ProviderId = 'mock' | 'zpay';
export type PayType = 'mock' | 'alipay' | 'wxpay';
export type PaymentMode = ProviderId;

/** Channels the administrator may enable for ZPay. */
export const ZPAY_CHANNELS: readonly Exclude<PayType, 'mock'>[] = ['alipay', 'wxpay'] as const;

/** Per-order snapshot written at order time: fulfilment never re-quotes (spec 5.3). */
export interface OrderSnapshot {
  planId: PlanId;
  planNameZh: string;
  planNameEn: string;
  tier: UserTier;
  periodDays: number;
  unitPriceCents: number;
  periods: number;
}

export interface PaymentOrder {
  id: string;
  outTradeNo: string;
  userId: string;
  usernameSnapshot: string;
  planId: PlanId;
  periods: number;
  action: OrderAction;
  listCents: number;
  creditCents: number;
  amountCents: number;
  provider: ProviderId;
  payType: PayType;
  status: OrderStatus;
  tradeNo: string | null;
  payUrl: string | null;
  qrCodeUrl: string | null;
  imgUrl: string | null;
  snapshot: OrderSnapshot;
  failureReason: string | null;
  lastQueriedAt: number | null;
  expiresAt: number;
  paidAt: number | null;
  notifiedAt: number | null;
  fulfilledAt: number | null;
  refundedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Appendix C of the spec: every value `subscription_events.kind` may hold. */
export const EVENT_KINDS = [
  'activated',
  'renewed',
  'upgraded',
  'canceled',
  'expired',
  'admin_grant',
  'admin_update',
  'admin_revoke',
  'order_created',
  'order_paid',
  'order_failed',
  'order_cancelled',
  'order_expired',
  'order_refunded',
  'amount_mismatch',
  'plan_updated',
  'config_updated',
  'mode_changed',
  'tier_manual_override',
  'legacy_backfill',
  'fulfillment_drift',
  'fulfillment_skipped',
  'fulfillment_resolved',
  'admin_export',
] as const;

export type SubscriptionEventKind = (typeof EVENT_KINDS)[number];

export interface SubscriptionEvent {
  id: string;
  userId: string | null;
  kind: SubscriptionEventKind;
  fromPlan: string | null;
  toPlan: string | null;
  periodEnd: number | null;
  orderId: string | null;
  actor: string;
  detail: string | null;
  createdAt: number;
}

/** What the gate knows about a user at one instant. */
export interface Entitlement {
  plan: BillingPlan;
  /** `null` = no row (free plan). */
  subscription: Subscription | null;
  exempt: boolean;
  windowStart: number;
  /** True when plan resolution failed and the free limits were applied (B-7). */
  failedClosed: boolean;
}

/** The stable error codes of appendix D (renaming one is a breaking change). */
export const BILLING_ERROR_CODES = [
  'invalid_plan',
  'invalid_periods',
  'invalid_pay_type',
  'downgrade_not_allowed',
  'permanent_grant_no_renew',
  'plan_not_purchasable',
  'order_rate_limited',
  'payment_gateway_unavailable',
  'billing_not_configured',
  'confirmation_required',
  'key_in_use',
  'admin_not_billable',
  'nothing_to_cancel',
  'order_not_cancellable',
  'not_a_mock_order',
  'mock_mode_off',
  'order_not_pending',
  'not_a_zpay_order',
  'order_not_refundable',
  'subscription_exists',
  'no_subscription',
  'free_plan_immutable_field',
  'order_superseded',
  'order_not_pending_attention',
] as const;

export type BillingErrorCode =
  | (typeof BILLING_ERROR_CODES)[number]
  | 'invalid_request'
  | 'forbidden'
  | 'not_found';

/** `request_logs.error` values the plan gate writes (appendix D). */
export const PLAN_DENIED_LOG_ERRORS = ['plan_rate_limited', 'plan_quota_exceeded'] as const;

/** Prefix of the message a refused key creation carries (appendix D). */
export const PLAN_KEY_LIMIT_PREFIX = 'plan_key_limit:';
