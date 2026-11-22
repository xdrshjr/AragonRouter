'use client';

import { useState, type ReactNode } from 'react';
import { ReceiptText, Search } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';
import {
  ORDER_STATUSES,
  adminOrdersExportUrl,
  listAdminOrders,
  requeryAdminOrder,
  type AdminOrderRow,
  type OrderStatus,
  type PaymentProviderId,
} from '@/components/console/api';
import { useDebouncedValue } from '@/components/console/agent/use-agent-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  ORDER_STATUS_KEYS,
  ORDER_STATUS_TONES,
  PAY_TYPE_KEYS,
  describeBillingError,
} from '@/components/console/billing/billing-copy';
import {
  formatCents,
  formatEpochDateTime,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { MockBadge } from '@/components/console/billing/MockBadge';
import { usePagedList } from '@/components/console/intelligence/use-paged-list';
import { RefundDialog } from '@/components/console/subscriptions/RefundDialog';
import { ExportCsvLink } from '@/components/console/subscriptions/ExportCsvLink';
import {
  EMPTY_ORDER_FILTERS,
  SEARCH_DEBOUNCE_MS,
  adminOrderActions,
  hasOrderFilters,
  orderFilterKey,
  toOrdersQuery,
  type OrderFilters,
} from '@/components/console/subscriptions/subscription-filters';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface OrdersTabProps {
  version: number;
  /** Called after a refund or a requery changed something. */
  onChanged: () => void;
  onManage: (userId: string) => void;
}

function OrderFilterBar({
  filters,
  onChange,
  exportHref,
}: {
  filters: OrderFilters;
  onChange: (next: OrderFilters) => void;
  exportHref: string;
}): ReactNode {
  const { t } = useI18n();
  const statusOptions = [
    { value: '', label: t('billing.admin.filter.anyStatus') },
    ...ORDER_STATUSES.map((id) => ({ value: id, label: t(ORDER_STATUS_KEYS[id]) })),
  ];
  const providerOptions = [
    { value: '', label: t('billing.admin.filter.anyMethod') },
    { value: 'mock', label: t('billing.payType.mock') },
    { value: 'zpay', label: t('billing.admin.filter.zpay') },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-full sm:w-56">
        <Input
          type="search"
          aria-label={t('billing.admin.filter.orderSearch')}
          placeholder={t('billing.admin.filter.orderSearchPlaceholder')}
          leading={<Search size={14} aria-hidden="true" />}
          value={filters.q}
          onChange={(event) => {
            onChange({ ...filters, q: event.target.value });
          }}
        />
      </div>
      <Select
        block={false}
        aria-label={t('billing.admin.filter.status')}
        value={filters.status}
        options={statusOptions}
        onChange={(event) => {
          onChange({ ...filters, status: event.target.value as OrderStatus | '' });
        }}
      />
      <Select
        block={false}
        aria-label={t('billing.admin.filter.method')}
        value={filters.provider}
        options={providerOptions}
        onChange={(event) => {
          onChange({ ...filters, provider: event.target.value as PaymentProviderId | '' });
        }}
      />
      <Input
        type="date"
        block={false}
        aria-label={t('billing.admin.filter.from')}
        value={filters.from}
        onChange={(event) => {
          onChange({ ...filters, from: event.target.value });
        }}
      />
      <Input
        type="date"
        block={false}
        aria-label={t('billing.admin.filter.to')}
        value={filters.to}
        onChange={(event) => {
          onChange({ ...filters, to: event.target.value });
        }}
      />
      <label className="flex cursor-pointer items-center gap-2 text-xs text-text">
        <Checkbox
          checked={filters.needsAttention}
          onCheckedChange={(on) => {
            onChange({ ...filters, needsAttention: on });
          }}
          label={t('billing.admin.filter.needsAttention')}
        />
        {t('billing.admin.filter.needsAttention')}
      </label>
      <span className="ml-auto">
        <ExportCsvLink href={exportHref} />
      </span>
    </div>
  );
}

interface RowProps {
  order: AdminOrderRow;
  requerying: boolean;
  onRequery: (order: AdminOrderRow) => void;
  onRefund: (order: AdminOrderRow) => void;
  onManage: (userId: string) => void;
}

function OrderRowView({ order, requerying, onRequery, onRefund, onManage }: RowProps): ReactNode {
  const { t, locale } = useI18n();
  const actions = adminOrderActions(order);
  return (
    <TableRow hover>
      <TableCell className="mono tabular whitespace-nowrap text-xs text-muted">
        {formatEpochDateTime(order.createdAt)}
      </TableCell>
      <TableCell className="max-w-[12rem]">
        {order.userId === null ? (
          <span className="mono block truncate text-xs text-text">{order.username}</span>
        ) : (
          <button
            type="button"
            className="mono block max-w-full truncate text-left text-xs text-brand hover:underline"
            onClick={() => {
              onManage(order.userId ?? '');
            }}
          >
            {order.username}
          </button>
        )}
        <span className="mono block truncate text-[11px] text-muted" title={order.outTradeNo}>
          {order.outTradeNo}
        </span>
      </TableCell>
      <TableCell className="max-w-[12rem]">
        <span className="block truncate">
          {t('billing.order.planTimes', {
            plan: pickLocalized(order.planName, locale),
            count: order.periods,
          })}
        </span>
      </TableCell>
      <TableCell align="right" numeric className="mono whitespace-nowrap">
        {formatCents(order.amountCents)}
      </TableCell>
      <TableCell>
        {order.provider === 'mock' ? (
          <MockBadge />
        ) : (
          <span className="text-xs text-muted">{t(PAY_TYPE_KEYS[order.payType])}</span>
        )}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone={ORDER_STATUS_TONES[order.status]} dot>
            {t(ORDER_STATUS_KEYS[order.status])}
          </Badge>
          {order.needsAttention ? (
            <Badge tone="danger">{t('billing.admin.orders.needsAttention')}</Badge>
          ) : null}
        </div>
        {order.failureReason === null ? null : (
          <span
            className="mt-0.5 block max-w-[12rem] truncate text-[11px] text-muted"
            title={order.failureReason}
          >
            {order.failureReason}
          </span>
        )}
      </TableCell>
      <TableCell align="right">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {actions.canRequery ? (
            <Button
              size="sm"
              variant="secondary"
              loading={requerying}
              loadingLabel={t('billing.admin.orders.requerying')}
              onClick={() => {
                onRequery(order);
              }}
            >
              {t('billing.admin.orders.requery')}
            </Button>
          ) : null}
          {actions.canMarkRefunded ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onRefund(order);
              }}
            >
              {t('billing.admin.orders.markRefunded')}
            </Button>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * The "Orders" tab: filter by state, method, order number, dates or "needs attention", then
 * re-ask ZPay about an unsettled real order or record a refund for a paid one. Both actions
 * follow the rules of spec 9.2 and refresh the list behind them.
 */
export function OrdersTab({ version, onChanged, onManage }: OrdersTabProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [filters, setFilters] = useState<OrderFilters>(EMPTY_ORDER_FILTERS);
  const [refunding, setRefunding] = useState<AdminOrderRow | null>(null);
  const [requeryingId, setRequeryingId] = useState<string | null>(null);
  const settled = useDebouncedValue(filters, SEARCH_DEBOUNCE_MS);
  const requery = useAsyncAction();
  useSessionExpiryRedirect(requery.error);
  const list = usePagedList(
    (cursor, signal) => listAdminOrders(toOrdersQuery(settled, cursor), signal),
    `${orderFilterKey(settled)}:${version}`,
  );

  const runRequery = (order: AdminOrderRow): void => {
    setRequeryingId(order.id);
    void requery
      .run(() => requeryAdminOrder(order.id))
      .then((result) => {
        setRequeryingId(null);
        if (result === null) return;
        toast.push({
          title: result.changed
            ? t('billing.admin.toast.requeryChanged')
            : t('billing.admin.toast.requerySame'),
          tone: result.changed ? 'success' : 'info',
        });
        onChanged();
      });
  };
  const hasFilters = hasOrderFilters(filters);
  return (
    <div className="space-y-3">
      <OrderFilterBar
        filters={filters}
        onChange={setFilters}
        exportHref={adminOrdersExportUrl(toOrdersQuery(filters, null))}
      />
      {requery.error === null ? null : (
        <p role="alert" className="text-xs text-danger">{describeBillingError(t, requery.error)}</p>
      )}
      <Card flush className="overflow-hidden">
        {list.error !== null && list.rows.length === 0 ? (
          <div className="p-4">
            <ErrorState
              message={describeBillingError(t, list.error)}
              action={
                <Button size="sm" variant="secondary" onClick={list.refresh}>
                  {t('billing.page.retry')}
                </Button>
              }
            />
          </div>
        ) : list.loading && list.rows.length === 0 ? (
          <LoadingBlock label={t('billing.admin.table.loading')} />
        ) : list.rows.length === 0 ? (
          <EmptyState
            compact
            icon={<ReceiptText size={18} aria-hidden="true" />}
            title={t('billing.admin.orders.emptyTitle')}
            action={
              hasFilters ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setFilters(EMPTY_ORDER_FILTERS);
                  }}
                >
                  {t('billing.admin.filter.clear')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table minWidth={980} caption={t('billing.admin.tabs.orders')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('billing.orders.colTime')}</TableHead>
                <TableHead>{t('billing.admin.table.user')}</TableHead>
                <TableHead>{t('billing.orders.colPlan')}</TableHead>
                <TableHead align="right">{t('billing.orders.colAmount')}</TableHead>
                <TableHead>{t('billing.orders.colMethod')}</TableHead>
                <TableHead>{t('billing.orders.colStatus')}</TableHead>
                <TableHead align="right">{t('billing.orders.colActions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.map((order) => (
                <OrderRowView
                  key={order.id}
                  order={order}
                  requerying={requeryingId === order.id}
                  onRequery={runRequery}
                  onRefund={setRefunding}
                  onManage={onManage}
                />
              ))}
            </TableBody>
          </Table>
        )}
        {list.hasMore ? (
          <div className="flex justify-end border-t border-border px-4 py-3">
            <Button
              size="sm"
              variant="secondary"
              onClick={list.loadMore}
              loading={list.loadingMore}
              loadingLabel={t('common.state.loading')}
            >
              {t('billing.admin.loadMore')}
            </Button>
          </div>
        ) : null}
      </Card>
      <RefundDialog
        order={refunding}
        onClose={() => { setRefunding(null); }}
        onRefunded={() => {
          setRefunding(null);
          toast.push({ title: t('billing.admin.toast.refunded'), tone: 'success' });
          onChanged();
        }}
      />
    </div>
  );
}
