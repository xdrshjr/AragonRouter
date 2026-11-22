import {
  readAdminOrderDetail,
  readAdminOrderRow,
  readAdminPlan,
  readAdminSubscriptionDetail,
  readAdminSubscriptionRow,
  readBillingConfig,
  readBillingEvent,
  readConnectionTest,
  readOverview,
  readRequeryResult,
  type AdminOrderDetail,
  type AdminOrderRow,
  type AdminPlan,
  type AdminPlanPatch,
  type AdminSubscriptionDetail,
  type AdminSubscriptionRow,
  type BillingConfigPatch,
  type BillingConfigView,
  type BillingEventView,
  type BillingOverview,
  type ConnectionTest,
  type GrantSubscriptionInput,
  type MarkRefundedInput,
  type RequeryResult,
  type UpdateSubscriptionInput,
} from './billing-admin-shapes';
import type { OrderStatus, PaymentProviderId, PlanId } from './billing-shapes';
import { ADMIN_API_BASE, adminRequest, unwrapData, unwrapList } from './transport';

/**
 * The administrator billing client (`/api/admin/billing/**`): payment configuration, plan
 * catalog, subscriptions, orders, overview and the audit timeline. Every write lands in the
 * server's audit trail; nothing here ever receives the ZPay secret back.
 */

/** Largest page the list endpoints accept. */
export const ADMIN_BILLING_MAX_LIMIT = 100;

/** Default page of the subscription and order tables. */
export const ADMIN_BILLING_PAGE_SIZE = 25;

type QueryValue = string | number | boolean | null | undefined;

/** `?a=1&b=2` from the entries that carry a value; the empty string when none does. */
export function buildBillingQuery(entries: Readonly<Record<string, QueryValue>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value === null || value === undefined || value === '' || value === false) continue;
    params.set(key, value === true ? '1' : String(value));
  }
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit) || limit < 1) return ADMIN_BILLING_PAGE_SIZE;
  return Math.min(Math.trunc(limit), ADMIN_BILLING_MAX_LIMIT);
}

/** Status filter of the subscription table (the empty value means "any"). */
export type SubscriptionStatusFilter = 'active' | 'free' | 'expired' | 'expiring' | 'permanent';

export interface AdminSubscriptionsQuery {
  plan?: PlanId | '';
  status?: SubscriptionStatusFilter | '';
  q?: string;
  /** `exhausted` = members at or over a plan limit in their current window. */
  usage?: 'exhausted' | '';
  limit?: number;
  cursor?: string | null;
}

export function buildAdminSubscriptionsQuery(query: AdminSubscriptionsQuery = {}): string {
  return buildBillingQuery({
    plan: query.plan,
    status: query.status,
    q: query.q?.trim(),
    usage: query.usage,
    limit: clampLimit(query.limit),
    cursor: query.cursor,
  });
}

export interface AdminOrdersQuery {
  status?: OrderStatus | '';
  provider?: PaymentProviderId | '';
  userId?: string;
  q?: string;
  /** Epoch milliseconds, inclusive. */
  from?: number | null;
  to?: number | null;
  needsAttention?: boolean;
  limit?: number;
  cursor?: string | null;
}

export function buildAdminOrdersQuery(query: AdminOrdersQuery = {}): string {
  return buildBillingQuery({
    status: query.status,
    provider: query.provider,
    userId: query.userId,
    q: query.q?.trim(),
    from: query.from,
    to: query.to,
    needsAttention: query.needsAttention,
    limit: clampLimit(query.limit),
    cursor: query.cursor,
  });
}

export interface AdminEventsQuery {
  kind?: string;
  userId?: string;
  limit?: number;
  cursor?: string | null;
}

export function buildAdminEventsQuery(query: AdminEventsQuery = {}): string {
  return buildBillingQuery({
    kind: query.kind,
    userId: query.userId,
    limit: clampLimit(query.limit),
    cursor: query.cursor,
  });
}

/** Same-origin URL of the subscriptions CSV for the current filters (no paging). */
export function adminSubscriptionsExportUrl(query: AdminSubscriptionsQuery = {}): string {
  const { plan, status, q, usage } = query;
  return `${ADMIN_API_BASE}${BASE}/subscriptions/export${buildBillingQuery({
    plan,
    status,
    q: q?.trim(),
    usage,
  })}`;
}

/** Same-origin URL of the orders CSV for the current filters (no paging). */
export function adminOrdersExportUrl(query: AdminOrdersQuery = {}): string {
  const { status, provider, userId, q, from, to, needsAttention } = query;
  return `${ADMIN_API_BASE}${BASE}/orders/export${buildBillingQuery({
    status,
    provider,
    userId,
    q: q?.trim(),
    from,
    to,
    needsAttention,
  })}`;
}

/** One keyset page: the rows and the cursor of the next page (`null` = last page). */
export interface BillingPage<T> {
  rows: T[];
  nextCursor: string | null;
}

function readPage<T>(payload: unknown, read: (raw: unknown) => T): BillingPage<T> {
  const list = unwrapList<unknown>(payload);
  return { rows: list.data.map(read), nextCursor: list.nextCursor };
}

const BASE = '/billing';

/* ----------------------------- configuration ----------------------------- */

export async function getBillingConfig(signal?: AbortSignal): Promise<BillingConfigView> {
  const payload = await adminRequest(`${BASE}/config`, { signal });
  return readBillingConfig(unwrapData<unknown>(payload));
}

/** `PATCH /api/admin/billing/config`: a partial write; the answer is the stored config. */
export async function updateBillingConfig(
  patch: BillingConfigPatch,
  signal?: AbortSignal,
): Promise<BillingConfigView> {
  const payload = await adminRequest(`${BASE}/config`, { method: 'PATCH', body: patch, signal });
  return readBillingConfig(unwrapData<unknown>(payload));
}

export async function testBillingConnection(signal?: AbortSignal): Promise<ConnectionTest> {
  const payload = await adminRequest(`${BASE}/config/test`, { method: 'POST', signal });
  return readConnectionTest(unwrapData<unknown>(payload));
}

/* --------------------------------- plans --------------------------------- */

export async function listAdminPlans(signal?: AbortSignal): Promise<AdminPlan[]> {
  const payload = await adminRequest(`${BASE}/plans`, { signal });
  return unwrapList<unknown>(payload).data.map(readAdminPlan);
}

export async function updateAdminPlan(
  id: PlanId,
  patch: AdminPlanPatch,
  signal?: AbortSignal,
): Promise<AdminPlan> {
  const payload = await adminRequest(`${BASE}/plans/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return readAdminPlan(unwrapData<unknown>(payload));
}

/* ----------------------------- subscriptions ----------------------------- */

export async function listAdminSubscriptions(
  query: AdminSubscriptionsQuery = {},
  signal?: AbortSignal,
): Promise<BillingPage<AdminSubscriptionRow>> {
  const payload = await adminRequest(
    `${BASE}/subscriptions${buildAdminSubscriptionsQuery(query)}`,
    { signal },
  );
  return readPage(payload, readAdminSubscriptionRow);
}

export async function grantSubscription(
  input: GrantSubscriptionInput,
  signal?: AbortSignal,
): Promise<AdminSubscriptionRow> {
  const payload = await adminRequest(`${BASE}/subscriptions`, {
    method: 'POST',
    body: input,
    signal,
  });
  return readAdminSubscriptionRow(unwrapData<unknown>(payload));
}

export async function getAdminSubscription(
  userId: string,
  signal?: AbortSignal,
): Promise<AdminSubscriptionDetail> {
  const payload = await adminRequest(`${BASE}/subscriptions/${encodeURIComponent(userId)}`, {
    signal,
  });
  return readAdminSubscriptionDetail(unwrapData<unknown>(payload));
}

export async function updateAdminSubscription(
  userId: string,
  patch: UpdateSubscriptionInput,
  signal?: AbortSignal,
): Promise<AdminSubscriptionRow> {
  const payload = await adminRequest(`${BASE}/subscriptions/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return readAdminSubscriptionRow(unwrapData<unknown>(payload));
}

/** `DELETE`: take the subscription away. No refund, and the member returns to the free plan. */
export async function revokeAdminSubscription(
  userId: string,
  signal?: AbortSignal,
): Promise<void> {
  await adminRequest(`${BASE}/subscriptions/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    signal,
  });
}

/* --------------------------------- orders -------------------------------- */

export async function listAdminOrders(
  query: AdminOrdersQuery = {},
  signal?: AbortSignal,
): Promise<BillingPage<AdminOrderRow>> {
  const payload = await adminRequest(`${BASE}/orders${buildAdminOrdersQuery(query)}`, { signal });
  return readPage(payload, readAdminOrderRow);
}

export async function getAdminOrder(id: string, signal?: AbortSignal): Promise<AdminOrderDetail> {
  const payload = await adminRequest(`${BASE}/orders/${encodeURIComponent(id)}`, { signal });
  return readAdminOrderDetail(unwrapData<unknown>(payload));
}

/** Ask ZPay again; a paid answer settles the order through the same path as the callback. */
export async function requeryAdminOrder(id: string, signal?: AbortSignal): Promise<RequeryResult> {
  const payload = await adminRequest(`${BASE}/orders/${encodeURIComponent(id)}/requery`, {
    method: 'POST',
    signal,
  });
  return readRequeryResult(unwrapData<unknown>(payload));
}

/** Record a refund. Bookkeeping only: the money is returned in the ZPay merchant console. */
export async function markAdminOrderRefunded(
  id: string,
  input: MarkRefundedInput = {},
  signal?: AbortSignal,
): Promise<AdminOrderRow> {
  const payload = await adminRequest(`${BASE}/orders/${encodeURIComponent(id)}/mark-refunded`, {
    method: 'POST',
    body: input,
    signal,
  });
  const data = unwrapData<{ order?: unknown }>(payload);
  return readAdminOrderRow(data.order);
}

/* ------------------------- overview and audit trail ----------------------- */

export async function getBillingOverview(signal?: AbortSignal): Promise<BillingOverview> {
  const payload = await adminRequest(`${BASE}/overview`, { signal });
  return readOverview(unwrapData<unknown>(payload));
}

export async function listBillingEvents(
  query: AdminEventsQuery = {},
  signal?: AbortSignal,
): Promise<BillingPage<BillingEventView>> {
  const payload = await adminRequest(`${BASE}/events${buildAdminEventsQuery(query)}`, { signal });
  return readPage(payload, readBillingEvent);
}
