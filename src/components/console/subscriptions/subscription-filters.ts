import type {
  AdminEventsQuery,
  AdminOrderRow,
  AdminOrdersQuery,
  AdminSubscriptionsQuery,
  OrderStatus,
  PaymentProviderId,
  PlanId,
  SubscriptionStatusFilter,
} from '@/components/console/api';
import { dateInputToEpoch } from '@/components/console/billing/billing-format';

/**
 * The filter state of the administrator tables and the rules that follow from a row.
 *
 * Kept free of React: a filter is a plain value, its query is a function of it, and which
 * buttons an order row gets (spec 9.2) is a decision on the row alone - all asserted without
 * rendering.
 */

/** Debounce so typing a name does not fire one request per keystroke. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Longest search text sent; the API matches prefixes and substrings of a username. */
export const SEARCH_MAX_LENGTH = 64;

export interface SubscriptionFilters {
  plan: PlanId | '';
  status: SubscriptionStatusFilter | '';
  q: string;
  /** `exhausted` = members at or over a plan limit in their current window. */
  usage?: 'exhausted' | '';
}

export const EMPTY_SUBSCRIPTION_FILTERS: SubscriptionFilters = { plan: '', status: '', q: '' };

export const SUBSCRIPTION_STATUS_FILTERS: readonly SubscriptionStatusFilter[] = [
  'active',
  'expiring',
  'permanent',
  'expired',
  'free',
];

function normalizeSearch(value: string): string {
  return value.trim().slice(0, SEARCH_MAX_LENGTH);
}

export function hasSubscriptionFilters(filters: SubscriptionFilters): boolean {
  return (
    filters.plan !== '' ||
    filters.status !== '' ||
    normalizeSearch(filters.q) !== '' ||
    (filters.usage ?? '') !== ''
  );
}

/** A stable string identifying a filter set, so a list restarts exactly when it changes. */
export function subscriptionFilterKey(filters: SubscriptionFilters): string {
  return JSON.stringify([
    filters.plan,
    filters.status,
    normalizeSearch(filters.q),
    filters.usage ?? '',
  ]);
}

export function toSubscriptionsQuery(
  filters: SubscriptionFilters,
  cursor: string | null,
): AdminSubscriptionsQuery {
  return {
    plan: filters.plan,
    status: filters.status,
    q: normalizeSearch(filters.q),
    usage: filters.usage ?? '',
    cursor,
  };
}

export interface OrderFilters {
  status: OrderStatus | '';
  provider: PaymentProviderId | '';
  q: string;
  needsAttention: boolean;
  /** `YYYY-MM-DD` text of a date input, or empty. */
  from: string;
  to: string;
}

export const EMPTY_ORDER_FILTERS: OrderFilters = {
  status: '',
  provider: '',
  q: '',
  needsAttention: false,
  from: '',
  to: '',
};

export function hasOrderFilters(filters: OrderFilters): boolean {
  return (
    filters.status !== '' ||
    filters.provider !== '' ||
    normalizeSearch(filters.q) !== '' ||
    filters.needsAttention ||
    filters.from !== '' ||
    filters.to !== ''
  );
}

export function orderFilterKey(filters: OrderFilters): string {
  return JSON.stringify([
    filters.status,
    filters.provider,
    normalizeSearch(filters.q),
    filters.needsAttention,
    filters.from,
    filters.to,
  ]);
}

/** Midnight at the start of the local day a date input names, or `null`. */
export function startOfDateInput(value: string): number | null {
  const end = dateInputToEpoch(value);
  if (end === null) return null;
  const day = new Date(end);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

export function toOrdersQuery(filters: OrderFilters, cursor: string | null): AdminOrdersQuery {
  return {
    status: filters.status,
    provider: filters.provider,
    q: normalizeSearch(filters.q),
    needsAttention: filters.needsAttention,
    from: startOfDateInput(filters.from),
    to: dateInputToEpoch(filters.to),
    cursor,
  };
}

export interface EventFilters {
  kind: string;
}

export const EMPTY_EVENT_FILTERS: EventFilters = { kind: '' };

export function toEventsQuery(filters: EventFilters, cursor: string | null): AdminEventsQuery {
  return { kind: filters.kind, cursor };
}

/** Which actions an order row offers an administrator (spec 9.2). */
export interface AdminOrderActions {
  /** Ask ZPay again: only a real-payment order that has not (yet) been seen as paid. */
  canRequery: boolean;
  /** Record a refund: only a paid order. */
  canMarkRefunded: boolean;
}

const REQUERYABLE: readonly OrderStatus[] = ['pending', 'expired', 'failed', 'cancelled'];

export function adminOrderActions(order: AdminOrderRow): AdminOrderActions {
  return {
    canRequery: order.provider === 'zpay' && REQUERYABLE.includes(order.status),
    canMarkRefunded: order.status === 'paid',
  };
}
