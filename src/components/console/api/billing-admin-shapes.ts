import { flag, listOf, num, numOrNull, oneOf, rec, text, textOrNull } from './billing-readers';
import { protocolShapeError } from './shapes';
import {
  MODEL_TIERS,
  PAY_TYPES,
  PLAN_IDS,
  SUBSCRIPTION_STATUSES,
  readLimits,
  readOrderView,
  readSubscriptionState,
  readUsage,
  type ModelTier,
  type OrderView,
  type PayType,
  type PlanId,
  type PlanLimits,
  type SubscriptionSource,
  type SubscriptionState,
  type SubscriptionStatus,
  type UsageSnapshot,
} from './billing-shapes';

/**
 * Wire shapes of the administrator billing surface (`/api/admin/billing/**`) and their
 * readers. Same rules as `./billing-shapes`: integer cents, epoch milliseconds, tolerant
 * readers, and a protocol fault only for a row that cannot be identified.
 */

/** Every kind a `subscription_events` row can carry (spec appendix C). */
export const BILLING_EVENT_KINDS = [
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
export type BillingEventKind = (typeof BILLING_EVENT_KINDS)[number];

export interface AdminSubscriptionRow {
  userId: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'member';
  accountStatus: string;
  planId: PlanId;
  status: SubscriptionStatus;
  source: SubscriptionSource | null;
  periodStart: number | null;
  periodEnd: number | null;
  daysLeft: number | null;
  usage: { requests: number; tokens: number };
  limits: PlanLimits;
}

export interface BillingEventView {
  id: string;
  userId: string | null;
  username: string | null;
  /** Kept as text: a newer server may send a kind this console does not know yet. */
  kind: string;
  fromPlan: string | null;
  toPlan: string | null;
  periodEnd: number | null;
  orderId: string | null;
  actor: string;
  detail: string | null;
  createdAt: number;
}

export interface AdminSubscriptionDetail {
  subscription: AdminSubscriptionRow;
  orders: OrderView[];
  events: BillingEventView[];
  usage: UsageSnapshot;
  limits: PlanLimits;
}

/** An order as the administrator list shows it: the member view plus who and which gateway id. */
export interface AdminOrderRow extends OrderView {
  userId: string | null;
  username: string;
  tradeNo: string | null;
  /** Paid but never fulfilled (spec 5.3.1): money in, no subscription out. */
  needsAttention: boolean;
  fulfilledAt: number | null;
  notifiedAt: number | null;
}

export interface AdminOrderDetail {
  order: AdminOrderRow;
  events: BillingEventView[];
}

export interface RequeryResult {
  order: AdminOrderRow;
  changed: boolean;
}

export interface BillingOverview {
  subscribersByPlan: Record<PlanId, number>;
  expiringIn7d: number;
  pendingOrders: number;
  revenue30d: { realCents: number; mockCents: number; paidOrders: number };
  mockModeOn: boolean;
  usersWithoutSubscription: number;
  ordersNeedingAttention: number;
  health: PaymentHealthView;
  /** 30 UTC days ending today (dense); real and simulated money are never summed. */
  series30d: RevenueDay[];
}

/** Payment channel signals (spec 15.3 W2-6); an older server omits them: `null` / `0`. */
export interface PaymentHealthView {
  lastNotifyAt: number | null;
  lastGatewayOkAt: number | null;
  lastGatewayFailAt: number | null;
  lastGatewayFailReason: string | null;
  lateSettled7d: number;
  exhaustedMembers: number;
}

export interface RevenueDay {
  /** `YYYY-MM-DD`, UTC. */
  day: string;
  realCents: number;
  mockCents: number;
  orders: number;
}

/** A plan with every editable field, as `GET /api/admin/billing/plans` lists it. */
export interface AdminPlan {
  id: PlanId;
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  priceCents: number;
  periodDays: number;
  tier: ModelTier;
  monthlyRequestLimit: number;
  monthlyTokenLimit: number;
  rpmLimit: number;
  maxActiveKeys: number;
  mediaQuotaPct: number;
  highlight: boolean;
  enabled: boolean;
  sortOrder: number;
  activeSubscribers: number;
}

/** The writable subset of {@link AdminPlan}; every field optional (partial update). */
export type AdminPlanPatch = Partial<Omit<AdminPlan, 'id' | 'activeSubscribers'>>;

export interface ZpayConfigView {
  apiUrl: string;
  pid: string;
  /** The secret itself never travels: only whether one is stored, and its masked tail. */
  keyConfigured: boolean;
  keyHint: string | null;
  channels: PayType[];
  verifyWithQuery: boolean;
}

export interface BillingConfigView {
  paymentMode: 'mock' | 'zpay';
  enforcement: 'on' | 'off';
  siteUrl: string;
  orderTtlMinutes: number;
  zpay: ZpayConfigView;
  notifyUrl: string;
  readiness: { zpayReady: boolean; missing: string[] };
  updatedAt: number | null;
  /** Non-blocking notes of a save, e.g. `siteUrl_not_https`. */
  warnings: string[];
}

/**
 * The write body of `PATCH /api/admin/billing/config`. `zpay.key` is the only place a secret
 * is ever sent: omitted keeps the stored value, `null` clears it, a string replaces it.
 */
export interface BillingConfigPatch {
  paymentMode?: 'mock' | 'zpay';
  enforcement?: 'on' | 'off';
  siteUrl?: string;
  orderTtlMinutes?: number;
  /** Must be the literal `ZPAY` when switching to real payment. */
  confirm?: string;
  zpay?: {
    apiUrl?: string;
    pid?: string;
    key?: string | null;
    channels?: PayType[];
    verifyWithQuery?: boolean;
  };
}

export const CONNECTION_RESULTS = ['reachable', 'bad_credentials', 'unreachable'] as const;
export type ConnectionResult = (typeof CONNECTION_RESULTS)[number];

export interface ConnectionTest {
  result: ConnectionResult;
  httpStatus: number | null;
  message: string;
}

/** Body of `POST /api/admin/billing/subscriptions` (grant). */
export interface GrantSubscriptionInput {
  userId: string;
  planId: PlanId;
  /** `null` = never expires. */
  periodEnd: number | null;
  note?: string;
}

/**
 * Body of `PATCH /api/admin/billing/subscriptions/{userId}`. `periodEnd` and `extendDays`
 * exclude each other.
 */
export interface UpdateSubscriptionInput {
  planId?: PlanId;
  periodEnd?: number | null;
  extendDays?: number;
  resetUsage?: true;
  note?: string;
  resolveOrderId?: string;
}

export interface MarkRefundedInput {
  revokeSubscription?: boolean;
  note?: string;
}

/* -------------------------------------------------------------------------- */
/* Readers                                                                     */
/* -------------------------------------------------------------------------- */

export function readAdminSubscriptionRow(raw: unknown): AdminSubscriptionRow {
  const record = rec(raw);
  if (typeof record.userId !== 'string') throw protocolShapeError('subscription');
  const usage = rec(record.usage);
  const state: SubscriptionState = readSubscriptionState(record);
  return {
    userId: record.userId,
    username: text(record.username),
    displayName: textOrNull(record.displayName),
    role: record.role === 'admin' ? 'admin' : 'member',
    accountStatus: text(record.accountStatus, 'active'),
    planId: oneOf(record.planId, PLAN_IDS, 'free'),
    status: oneOf(record.status, SUBSCRIPTION_STATUSES, 'free'),
    source: state.source,
    periodStart: state.periodStart,
    periodEnd: state.periodEnd,
    daysLeft: state.daysLeft,
    usage: { requests: num(usage.requests), tokens: num(usage.tokens) },
    limits: readLimits(record.limits),
  };
}

export function readBillingEvent(raw: unknown): BillingEventView {
  const record = rec(raw);
  if (typeof record.id !== 'string') throw protocolShapeError('event');
  return {
    id: record.id,
    userId: textOrNull(record.userId),
    username: textOrNull(record.username),
    kind: text(record.kind, 'unknown'),
    fromPlan: textOrNull(record.fromPlan),
    toPlan: textOrNull(record.toPlan),
    periodEnd: numOrNull(record.periodEnd),
    orderId: textOrNull(record.orderId),
    actor: text(record.actor, 'system'),
    detail: textOrNull(record.detail),
    createdAt: num(record.createdAt),
  };
}

function readEvents(raw: unknown): BillingEventView[] {
  return Array.isArray(raw) ? raw.map(readBillingEvent) : [];
}

export function readAdminSubscriptionDetail(raw: unknown): AdminSubscriptionDetail {
  const record = rec(raw);
  return {
    subscription: readAdminSubscriptionRow(record.subscription),
    orders: Array.isArray(record.orders) ? record.orders.map(readOrderView) : [],
    events: readEvents(record.events),
    usage: readUsage(record.usage),
    limits: readLimits(record.limits),
  };
}

export function readAdminOrderRow(raw: unknown): AdminOrderRow {
  const record = rec(raw);
  return {
    ...readOrderView(raw),
    userId: textOrNull(record.userId),
    username: text(record.username),
    tradeNo: textOrNull(record.tradeNo),
    needsAttention: flag(record.needsAttention),
    fulfilledAt: numOrNull(record.fulfilledAt),
    notifiedAt: numOrNull(record.notifiedAt),
  };
}

export function readAdminOrderDetail(raw: unknown): AdminOrderDetail {
  const record = rec(raw);
  return { order: readAdminOrderRow(record.order), events: readEvents(record.events) };
}

export function readRequeryResult(raw: unknown): RequeryResult {
  const record = rec(raw);
  return { order: readAdminOrderRow(record.order), changed: flag(record.changed) };
}

export function readOverview(raw: unknown): BillingOverview {
  const record = rec(raw);
  const byPlan = rec(record.subscribersByPlan);
  const revenue = rec(record.revenue30d);
  const subscribersByPlan = Object.fromEntries(
    PLAN_IDS.map((id) => [id, num(byPlan[id])]),
  ) as Record<PlanId, number>;
  return {
    subscribersByPlan,
    expiringIn7d: num(record.expiringIn7d),
    pendingOrders: num(record.pendingOrders),
    revenue30d: {
      realCents: num(revenue.realCents),
      mockCents: num(revenue.mockCents),
      paidOrders: num(revenue.paidOrders),
    },
    mockModeOn: flag(record.mockModeOn),
    usersWithoutSubscription: num(record.usersWithoutSubscription),
    ordersNeedingAttention: num(record.ordersNeedingAttention),
    health: readPaymentHealth(record.health),
    series30d: Array.isArray(record.series30d)
      ? record.series30d
          .map(readRevenueDay)
          .filter((entry): entry is RevenueDay => entry !== null)
      : [],
  };
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

function readRevenueDay(raw: unknown): RevenueDay | null {
  const record = rec(raw);
  if (typeof record.day !== 'string' || !DAY_TEXT.test(record.day)) return null;
  return {
    day: record.day,
    realCents: num(record.realCents),
    mockCents: num(record.mockCents),
    orders: num(record.orders),
  };
}

function readPaymentHealth(raw: unknown): PaymentHealthView {
  const record = rec(raw);
  return {
    lastNotifyAt: numOrNull(record.lastNotifyAt),
    lastGatewayOkAt: numOrNull(record.lastGatewayOkAt),
    lastGatewayFailAt: numOrNull(record.lastGatewayFailAt),
    lastGatewayFailReason: textOrNull(record.lastGatewayFailReason),
    lateSettled7d: num(record.lateSettled7d),
    exhaustedMembers: num(record.exhaustedMembers),
  };
}

export function readAdminPlan(raw: unknown): AdminPlan {
  const record = rec(raw);
  if (typeof record.id !== 'string') throw protocolShapeError('plan');
  return {
    id: oneOf(record.id, PLAN_IDS, 'free'),
    nameZh: text(record.nameZh),
    nameEn: text(record.nameEn),
    descriptionZh: text(record.descriptionZh),
    descriptionEn: text(record.descriptionEn),
    priceCents: num(record.priceCents),
    periodDays: num(record.periodDays, 30),
    tier: oneOf(record.tier, MODEL_TIERS, 'basic'),
    monthlyRequestLimit: num(record.monthlyRequestLimit),
    monthlyTokenLimit: num(record.monthlyTokenLimit),
    rpmLimit: num(record.rpmLimit),
    maxActiveKeys: num(record.maxActiveKeys),
    mediaQuotaPct: num(record.mediaQuotaPct, 100),
    highlight: flag(record.highlight),
    enabled: flag(record.enabled),
    sortOrder: num(record.sortOrder),
    activeSubscribers: num(record.activeSubscribers),
  };
}

export function readBillingConfig(raw: unknown): BillingConfigView {
  const record = rec(raw);
  const zpay = rec(record.zpay);
  const readiness = rec(record.readiness);
  return {
    paymentMode: record.paymentMode === 'zpay' ? 'zpay' : 'mock',
    enforcement: record.enforcement === 'off' ? 'off' : 'on',
    siteUrl: text(record.siteUrl),
    orderTtlMinutes: num(record.orderTtlMinutes, 30),
    zpay: {
      apiUrl: text(zpay.apiUrl),
      pid: text(zpay.pid),
      keyConfigured: flag(zpay.keyConfigured),
      keyHint: textOrNull(zpay.keyHint),
      channels: listOf(zpay.channels, PAY_TYPES),
      verifyWithQuery: zpay.verifyWithQuery !== false,
    },
    notifyUrl: text(record.notifyUrl),
    readiness: {
      zpayReady: flag(readiness.zpayReady),
      missing: Array.isArray(readiness.missing)
        ? readiness.missing.filter((entry): entry is string => typeof entry === 'string')
        : [],
    },
    updatedAt: numOrNull(record.updatedAt),
    warnings: Array.isArray(record.warnings)
      ? record.warnings.filter((entry): entry is string => typeof entry === 'string')
      : [],
  };
}

export function readConnectionTest(raw: unknown): ConnectionTest {
  const record = rec(raw);
  return {
    result: oneOf(record.result, CONNECTION_RESULTS, 'unreachable'),
    httpStatus: numOrNull(record.httpStatus),
    message: text(record.message),
  };
}
