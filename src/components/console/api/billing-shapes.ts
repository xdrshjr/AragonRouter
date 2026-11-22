import {
  flag,
  listOf,
  num,
  numOrNull,
  oneOf,
  rec,
  strings,
  text,
  textOrNull,
} from './billing-readers';
import { protocolShapeError } from './shapes';

/**
 * Wire shapes of the member billing surface (`/api/me/subscription`, `/api/me/orders`,
 * `GET /api/billing/plans`) and the defensive readers that turn a response into them.
 *
 * Money is always an integer number of cents (`...Cents`) and time is epoch milliseconds, as
 * the contract states; nothing here converts either. A reader never throws for a missing
 * optional field - the page degrades to a harmless default instead of blanking - and only an
 * object that cannot be told apart from another (an order without an id) is a protocol fault.
 */

/** The four fixed plan ids; the catalog never grows or shrinks (spec PD-3). */
export const PLAN_IDS = ['free', 'basic', 'advanced', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const ORDER_STATUSES = [
  'pending',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** A status no later read can change, so polling stops there. */
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = [
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
];

export const PAYMENT_PROVIDERS = ['mock', 'zpay'] as const;
export type PaymentProviderId = (typeof PAYMENT_PROVIDERS)[number];

/** Channels a member can choose in real-payment mode. */
export const PAY_TYPES = ['alipay', 'wxpay'] as const;
export type PayType = (typeof PAY_TYPES)[number];
/** What an order records: a real channel, or `mock` for the simulated cashier. */
export type OrderPayType = PayType | 'mock';

export const ORDER_ACTIONS = ['new', 'renew', 'upgrade'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

export const SUBSCRIPTION_STATUSES = ['active', 'free', 'expired'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_SOURCES = ['purchase', 'admin', 'legacy'] as const;
export type SubscriptionSource = (typeof SUBSCRIPTION_SOURCES)[number];

/** The model tiers a plan projects onto (the existing authorization matrix). */
export const MODEL_TIERS = ['basic', 'standard', 'premium'] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

/** `{zh, en}` pair the catalog ships; the page picks one by the active language. */
export interface LocalizedText {
  zh: string;
  en: string;
}

/** Every limit a plan sets; `0` means "no limit" for the first four. */
export interface PlanLimits {
  requests: number;
  tokens: number;
  rpm: number;
  keys: number;
  mediaQuotaPct: number;
}

/** One card of the public catalog. */
export interface PlanCard {
  id: PlanId;
  name: LocalizedText;
  description: LocalizedText;
  priceCents: number;
  periodDays: number;
  highlight: boolean;
  purchasable: boolean;
  tier: ModelTier;
  limits: PlanLimits;
  features: { zh: string[]; en: string[] };
}

/** The plan a member is on, as `GET /api/me/subscription` summarizes it. */
export interface PlanSummary {
  id: PlanId;
  name: LocalizedText;
  tier: ModelTier;
  priceCents: number;
  periodDays: number;
}

export interface SubscriptionState {
  status: SubscriptionStatus;
  source: SubscriptionSource | null;
  periodStart: number | null;
  /** `null` = never expires (free plan or an administrator's permanent grant). */
  periodEnd: number | null;
  daysLeft: number | null;
  pricePaidCents: number;
}

export interface UsageSnapshot {
  windowStart: number;
  resetsAt: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  activeKeys: number;
}

export interface PaymentInfo {
  mode: 'mock' | 'zpay';
  channels: PayType[];
}

export interface PlanActions {
  canRenew: boolean;
  canUpgradeTo: PlanId[];
  canCancel: boolean;
  downgradeBlocked: PlanId[];
}

/**
 * Whether a paid order really changed the subscription: `pending_review` (paid but skipped or
 * not yet handled) must never be shown to the member as a success.
 */
export const ORDER_DELIVERIES = ['delivered', 'pending_review', 'not_applicable'] as const;
export type OrderDelivery = (typeof ORDER_DELIVERIES)[number];

export interface OrderView {
  id: string;
  outTradeNo: string;
  planId: PlanId;
  planName: LocalizedText;
  periods: number;
  action: OrderAction;
  amountCents: number;
  listCents: number;
  creditCents: number;
  provider: PaymentProviderId;
  payType: OrderPayType;
  status: OrderStatus;
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
  /** Set once an administrator recorded a refund; `null` for older servers. */
  refundedAt: number | null;
  failureReason: string | null;
  /** Gateway order number, for receipts; `null` for an older server or a mock order. */
  tradeNo: string | null;
  delivery: OrderDelivery;
  /** The money arrived after the order's own validity window had run out. */
  paidLate: boolean;
}

export interface MySubscription {
  plan: PlanSummary;
  subscription: SubscriptionState;
  usage: UsageSnapshot;
  payment: PaymentInfo;
  limits: PlanLimits;
  exempt: boolean;
  actions: PlanActions;
  pendingOrder: OrderView | null;
}

/** Price preview of one purchase (`GET /api/me/subscription/quote`). */
export interface Quote {
  planId: PlanId;
  periods: number;
  action: OrderAction;
  listCents: number;
  creditCents: number;
  payableCents: number;
  newPeriodEnd: number | null;
}

/** How the member pays an order: the simulated cashier, or a scannable code. */
export type PayInstruction =
  | { kind: 'mock' }
  | { kind: 'qr'; qrCodeUrl: string | null; imgUrl: string | null; payUrl: string | null };

export interface CreatedOrder {
  order: OrderView;
  pay: PayInstruction;
}

/** `GET /api/me/orders/{id}`: the order, how to pay it while pending, the result once paid. */
export interface OrderDetail {
  order: OrderView;
  pay: PayInstruction | null;
  subscription: SubscriptionState | null;
}

export interface OrdersPage {
  orders: OrderView[];
  nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/* Readers                                                                     */
/* -------------------------------------------------------------------------- */

export function readLocalized(raw: unknown): LocalizedText {
  const record = rec(raw);
  const en = text(record.en);
  return { zh: text(record.zh, en), en: en || text(record.zh) };
}

export function readLimits(raw: unknown): PlanLimits {
  const record = rec(raw);
  return {
    requests: num(record.requests),
    tokens: num(record.tokens),
    rpm: num(record.rpm),
    keys: num(record.keys),
    mediaQuotaPct: num(record.mediaQuotaPct, 100),
  };
}

export function readPlanCard(raw: unknown): PlanCard {
  const record = rec(raw);
  if (typeof record.id !== 'string') throw protocolShapeError('plan');
  const features = rec(record.features);
  return {
    id: oneOf(record.id, PLAN_IDS, 'free'),
    name: readLocalized(record.name),
    description: readLocalized(record.description),
    priceCents: num(record.priceCents),
    periodDays: num(record.periodDays, 30),
    highlight: flag(record.highlight),
    purchasable: flag(record.purchasable),
    tier: oneOf(record.tier, MODEL_TIERS, 'basic'),
    limits: readLimits(record.limits),
    features: { zh: strings(features.zh), en: strings(features.en) },
  };
}

function readPlanSummary(raw: unknown): PlanSummary {
  const record = rec(raw);
  return {
    id: oneOf(record.id, PLAN_IDS, 'free'),
    name: readLocalized(record.name),
    tier: oneOf(record.tier, MODEL_TIERS, 'basic'),
    priceCents: num(record.priceCents),
    periodDays: num(record.periodDays, 30),
  };
}

export function readSubscriptionState(raw: unknown): SubscriptionState {
  const record = rec(raw);
  const source = record.source;
  return {
    status: oneOf(record.status, SUBSCRIPTION_STATUSES, 'free'),
    source: (SUBSCRIPTION_SOURCES as readonly unknown[]).includes(source)
      ? (source as SubscriptionSource)
      : null,
    periodStart: numOrNull(record.periodStart),
    periodEnd: numOrNull(record.periodEnd),
    daysLeft: numOrNull(record.daysLeft),
    pricePaidCents: num(record.pricePaidCents),
  };
}

export function readUsage(raw: unknown): UsageSnapshot {
  const record = rec(raw);
  return {
    windowStart: num(record.windowStart),
    resetsAt: num(record.resetsAt),
    requests: num(record.requests),
    inputTokens: num(record.inputTokens),
    outputTokens: num(record.outputTokens),
    activeKeys: num(record.activeKeys),
  };
}

export function readOrderView(raw: unknown): OrderView {
  const record = rec(raw);
  if (typeof record.id !== 'string' || record.id.length === 0) throw protocolShapeError('order');
  return {
    id: record.id,
    outTradeNo: text(record.outTradeNo),
    planId: oneOf(record.planId, PLAN_IDS, 'free'),
    planName: readLocalized(record.planName),
    periods: num(record.periods, 1),
    action: oneOf(record.action, ORDER_ACTIONS, 'new'),
    amountCents: num(record.amountCents),
    listCents: num(record.listCents),
    creditCents: num(record.creditCents),
    provider: oneOf(record.provider, PAYMENT_PROVIDERS, 'mock'),
    payType: oneOf(record.payType, ['mock', ...PAY_TYPES] as const, 'mock'),
    status: oneOf(record.status, ORDER_STATUSES, 'pending'),
    createdAt: num(record.createdAt),
    expiresAt: num(record.expiresAt),
    paidAt: numOrNull(record.paidAt),
    refundedAt: numOrNull(record.refundedAt),
    failureReason: textOrNull(record.failureReason),
    tradeNo: textOrNull(record.tradeNo),
    delivery: oneOf(record.delivery, ORDER_DELIVERIES, 'not_applicable'),
    paidLate: flag(record.paidLate),
  };
}

function readActions(raw: unknown): PlanActions {
  const record = rec(raw);
  return {
    canRenew: flag(record.canRenew),
    canUpgradeTo: listOf(record.canUpgradeTo, PLAN_IDS),
    canCancel: flag(record.canCancel),
    downgradeBlocked: listOf(record.downgradeBlocked, PLAN_IDS),
  };
}

export function readMySubscription(raw: unknown): MySubscription {
  const record = rec(raw);
  const payment = rec(record.payment);
  const pending = record.pendingOrder;
  return {
    plan: readPlanSummary(record.plan),
    subscription: readSubscriptionState(record.subscription),
    usage: readUsage(record.usage),
    payment: {
      mode: oneOf(payment.mode, PAYMENT_PROVIDERS, 'mock'),
      channels: listOf(payment.channels, PAY_TYPES),
    },
    limits: readLimits(record.limits),
    exempt: flag(record.exempt),
    actions: readActions(record.actions),
    pendingOrder: pending === null || pending === undefined ? null : readOrderView(pending),
  };
}

export function readQuote(raw: unknown): Quote {
  const record = rec(raw);
  return {
    planId: oneOf(record.planId, PLAN_IDS, 'free'),
    periods: num(record.periods, 1),
    action: oneOf(record.action, ORDER_ACTIONS, 'new'),
    listCents: num(record.listCents),
    creditCents: num(record.creditCents),
    payableCents: num(record.payableCents),
    newPeriodEnd: numOrNull(record.newPeriodEnd),
  };
}

/** `{kind:'mock'}` or a code to scan; a missing instruction on a pending mock order is `mock`. */
export function readPayInstruction(raw: unknown): PayInstruction | null {
  if (raw === null || raw === undefined) return null;
  const record = rec(raw);
  if (record.kind === 'qr') {
    return {
      kind: 'qr',
      qrCodeUrl: textOrNull(record.qrCodeUrl),
      imgUrl: textOrNull(record.imgUrl),
      payUrl: textOrNull(record.payUrl),
    };
  }
  return record.kind === 'mock' ? { kind: 'mock' } : null;
}

export function readCreatedOrder(raw: unknown): CreatedOrder {
  const record = rec(raw);
  return {
    order: readOrderView(record.order),
    pay: readPayInstruction(record.pay) ?? { kind: 'mock' },
  };
}

export function readOrderDetail(raw: unknown): OrderDetail {
  const record = rec(raw);
  const subscription = record.subscription;
  return {
    order: readOrderView(record.order),
    pay: readPayInstruction(record.pay),
    subscription:
      subscription === null || subscription === undefined
        ? null
        : readSubscriptionState(subscription),
  };
}
