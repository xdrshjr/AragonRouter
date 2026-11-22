import { buildCsv } from '@/lib/csv';
import { appendEvent } from './events';
import { listOrders, type ListOrdersFilter } from './orders';
import { formatCents } from './pricing';
import {
  listSubscriptions,
  type AdminSubscriptionRow,
  type ListSubscriptionsFilter,
} from './subscription-admin';
import type { PaymentOrder } from './types';
import { toAdminOrderRow } from './views';

/**
 * Administrator CSV exports (spec 15.3 W2-5). Pure builders over the same list functions the
 * console uses, so an export can never disagree with the screen. No secret, pay link or QR
 * code is ever a column.
 */

export const EXPORT_ROW_CAP = 5000;
const PAGE_SIZE = 100;
const FILTER_DETAIL_MAX = 120;

export interface CsvExport {
  csv: string;
  rows: number;
  truncated: boolean;
}

const ORDER_HEADER = [
  'orderNo',
  'username',
  'plan',
  'periods',
  'action',
  'list_yuan',
  'credit_yuan',
  'amount_yuan',
  'provider',
  'pay_type',
  'status',
  'trade_no',
  'created_at',
  'paid_at',
  'expires_at',
  'refunded_at',
  'delivery',
  'failure_reason',
] as const;

const SUBSCRIPTION_HEADER = [
  'username',
  'plan',
  'status',
  'source',
  'period_start',
  'period_end',
  'days_left',
  'requests_used',
  'requests_limit',
  'tokens_used',
  'tokens_limit',
] as const;

const iso = (at: number | null): string => (at === null ? '' : new Date(at).toISOString());

function orderCells(source: PaymentOrder): Array<string | number> {
  const order = toAdminOrderRow(source);
  return [
    order.outTradeNo,
    order.username,
    order.planId,
    order.periods,
    order.action,
    formatCents(order.listCents),
    formatCents(order.creditCents),
    formatCents(order.amountCents),
    order.provider,
    order.payType,
    order.status,
    order.tradeNo ?? '',
    iso(order.createdAt),
    iso(order.paidAt),
    iso(order.expiresAt),
    iso(source.refundedAt),
    order.delivery,
    order.failureReason ?? '',
  ];
}

/** Orders matching the list filters, newest first, at most {@link EXPORT_ROW_CAP} rows. */
export function buildOrdersCsv(filter: ListOrdersFilter = {}): CsvExport {
  const collected: PaymentOrder[] = [];
  let cursor: string | null = null;
  let more = false;
  do {
    const page = listOrders({ ...filter, limit: PAGE_SIZE, cursor });
    collected.push(...page.orders);
    cursor = page.nextCursor;
    more = cursor !== null;
  } while (more && collected.length <= EXPORT_ROW_CAP);
  const truncated = collected.length > EXPORT_ROW_CAP;
  const rows = collected.slice(0, EXPORT_ROW_CAP);
  return {
    csv: buildCsv(ORDER_HEADER, rows.map(orderCells)),
    rows: rows.length,
    truncated,
  };
}

function subscriptionCells(row: AdminSubscriptionRow): Array<string | number> {
  return [
    row.username,
    row.planId,
    row.status,
    row.source ?? '',
    iso(row.periodStart),
    iso(row.periodEnd),
    row.daysLeft ?? '',
    row.usage.requests,
    row.limits.requests,
    row.usage.tokens,
    row.limits.tokens,
  ];
}

/**
 * Members with their plan. `listSubscriptions` clamps a page to 100 and is cursor-paginated,
 * so this loops at most 50 pages; administrators are dropped before counting and truncating.
 */
export function buildSubscriptionsCsv(
  filter: Omit<ListSubscriptionsFilter, 'limit' | 'cursor'> = {},
  now: number = Date.now(),
): CsvExport {
  const members: AdminSubscriptionRow[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < EXPORT_ROW_CAP / PAGE_SIZE; pageNumber += 1) {
    const page = listSubscriptions({ ...filter, limit: PAGE_SIZE, cursor }, now);
    members.push(...page.rows.filter((row) => row.role !== 'admin'));
    cursor = page.nextCursor;
    if (cursor === null) break;
  }
  const truncated = members.length > EXPORT_ROW_CAP || cursor !== null;
  const rows = members.slice(0, EXPORT_ROW_CAP);
  return {
    csv: buildCsv(SUBSCRIPTION_HEADER, rows.map(subscriptionCells)),
    rows: rows.length,
    truncated,
  };
}

/** `aragon-<kind>-<UTC date>.csv`: built from the clock only, so it is safe in a header. */
export function exportFileName(kind: 'orders' | 'subscriptions', now: number = Date.now()): string {
  return `aragon-${kind}-${new Date(now).toISOString().slice(0, 10)}.csv`;
}

/** `key=value` pairs of the filters that were set, cleaned and capped for the audit line. */
export function describeFilters(
  filter: Record<string, string | number | boolean | undefined>,
): string {
  const parts = Object.entries(filter)
    .filter(([, value]) => value !== undefined && value !== '' && value !== false)
    .map(([key, value]) => `${key}=${String(value)}`);
  return parts.join(' ').slice(0, FILTER_DETAIL_MAX);
}

/** One audit row per export (R-20). */
export function recordExport(
  kind: 'orders' | 'subscriptions',
  result: CsvExport,
  filters: string,
  adminId: string,
  now: number = Date.now(),
): void {
  appendEvent(
    {
      kind: 'admin_export',
      actor: `admin:${adminId}`,
      detail: `${kind} rows=${result.rows}${result.truncated ? ' truncated' : ''} filters=${filters || 'none'}`,
    },
    now,
  );
}
