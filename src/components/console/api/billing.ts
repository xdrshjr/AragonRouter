import {
  readCreatedOrder,
  readMySubscription,
  readOrderDetail,
  readOrderView,
  readPlanCard,
  readQuote,
  readSubscriptionState,
  type CreatedOrder,
  type MySubscription,
  type OrderDetail,
  type OrderStatus,
  type OrderView,
  type OrdersPage,
  type PayType,
  type PlanCard,
  type PlanId,
  type Quote,
  type SubscriptionState,
} from './billing-shapes';
import { rec } from './billing-readers';
import { billingRequest, meRequest, unwrapData, unwrapList } from './transport';

/**
 * The member billing client: the public plan catalog and everything `/api/me/subscription`
 * and `/api/me/orders` offer. Every call is scoped to the caller by the server, so nothing
 * here takes a user id. Amounts are integer cents and times are epoch milliseconds, exactly
 * as received; formatting is the view's job.
 */

/** Orders a member can list per page (the API caps it at 50). */
export const MY_ORDERS_PAGE_SIZE = 20;

/** `GET /api/billing/plans`: the public catalog, cheapest first as the server orders it. */
export async function listPlanCards(signal?: AbortSignal): Promise<PlanCard[]> {
  const payload = await billingRequest('/plans', { signal });
  const data = rec(unwrapData<unknown>(payload));
  return Array.isArray(data.plans) ? data.plans.map(readPlanCard) : [];
}

/** `GET /api/me/subscription`: current plan, usage, limits, payment mode and allowed actions. */
export async function getMySubscription(signal?: AbortSignal): Promise<MySubscription> {
  const payload = await meRequest('/subscription', { signal });
  return readMySubscription(unwrapData<unknown>(payload));
}

/** The `?plan=&periods=` query of a quote request. */
export function buildQuoteQuery(planId: PlanId, periods: number): string {
  const params = new URLSearchParams({ plan: planId, periods: String(periods) });
  return `?${params.toString()}`;
}

/** `GET /api/me/subscription/quote`: what buying `periods` of `planId` would cost right now. */
export async function getSubscriptionQuote(
  planId: PlanId,
  periods: number,
  signal?: AbortSignal,
): Promise<Quote> {
  const payload = await meRequest(`/subscription/quote${buildQuoteQuery(planId, periods)}`, {
    signal,
  });
  return readQuote(unwrapData<unknown>(payload));
}

/** `POST /api/me/subscription/cancel`: give up the remaining time and return to the free plan. */
export async function cancelMySubscription(signal?: AbortSignal): Promise<SubscriptionState> {
  const payload = await meRequest('/subscription/cancel', {
    method: 'POST',
    body: { confirm: true },
    signal,
  });
  return readSubscriptionState(rec(unwrapData<unknown>(payload)).subscription);
}

/** Filters of `GET /api/me/orders`; every field optional. */
export interface MyOrdersQuery {
  status?: OrderStatus;
  limit?: number;
  cursor?: string | null;
}

/** The `?status=&limit=&cursor=` query of the order list; empty when nothing is set. */
export function buildMyOrdersQuery(query: MyOrdersQuery = {}): string {
  const params = new URLSearchParams();
  if (query.status !== undefined) params.set('status', query.status);
  if (query.limit !== undefined && Number.isFinite(query.limit) && query.limit >= 1) {
    params.set('limit', String(Math.min(Math.trunc(query.limit), 50)));
  }
  if (typeof query.cursor === 'string' && query.cursor.length > 0) {
    params.set('cursor', query.cursor);
  }
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

/** `GET /api/me/orders`: the caller's own orders, newest first. */
export async function listMyOrders(
  query: MyOrdersQuery = {},
  signal?: AbortSignal,
): Promise<OrdersPage> {
  const payload = await meRequest(`/orders${buildMyOrdersQuery(query)}`, { signal });
  const list = unwrapList<unknown>(payload);
  return { orders: list.data.map(readOrderView), nextCursor: list.nextCursor };
}

/** Input of {@link createMyOrder}. `payType` only matters while real payment is on. */
export interface CreateOrderInput {
  planId: PlanId;
  periods: number;
  payType?: PayType;
  device?: 'pc' | 'mobile';
}

/**
 * `POST /api/me/orders`: open an order. The answer says how to pay it: the simulated cashier
 * (`mock`) or a code to scan (`qr`). A gateway that is down answers 502 and records the
 * order as failed - it never silently completes it.
 */
export async function createMyOrder(
  input: CreateOrderInput,
  signal?: AbortSignal,
): Promise<CreatedOrder> {
  const payload = await meRequest('/orders', { method: 'POST', body: input, signal });
  return readCreatedOrder(unwrapData<unknown>(payload));
}

/** `GET /api/me/orders/{id}`: a read that also polls the gateway while the order is pending. */
export async function getMyOrder(id: string, signal?: AbortSignal): Promise<OrderDetail> {
  const payload = await meRequest(`/orders/${encodeURIComponent(id)}`, { signal });
  return readOrderDetail(unwrapData<unknown>(payload));
}

/** `DELETE /api/me/orders/{id}`: cancel a pending order. */
export async function cancelMyOrder(id: string, signal?: AbortSignal): Promise<OrderView> {
  const payload = await meRequest(`/orders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
  return readOrderView(rec(unwrapData<unknown>(payload)).order);
}

/** The two things the simulated cashier can report. */
export type MockOutcome = 'success' | 'fail';

/** What the simulated cashier answers: the settled order, and the subscription when it paid. */
export interface MockPayResult {
  order: OrderView;
  subscription: SubscriptionState | null;
}

/** `POST /api/me/orders/{id}/mock-pay`: finish a simulated order as paid or failed. */
export async function mockPayOrder(
  id: string,
  outcome: MockOutcome,
  signal?: AbortSignal,
): Promise<MockPayResult> {
  const payload = await meRequest(`/orders/${encodeURIComponent(id)}/mock-pay`, {
    method: 'POST',
    body: { outcome },
    signal,
  });
  const data = rec(unwrapData<unknown>(payload));
  const subscription = data.subscription;
  return {
    order: readOrderView(data.order),
    subscription:
      subscription === null || subscription === undefined
        ? null
        : readSubscriptionState(subscription),
  };
}
