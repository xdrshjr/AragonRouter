'use client';

import type { ReactNode } from 'react';
import { ReceiptText } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { OrderView } from '@/components/console/api';
import {
  PAY_TYPE_KEYS,
  describeBillingError,
  hasReceipt,
  orderBadgeOf,
  orderRowActions,
  showsLatePaymentHint,
} from '@/components/console/billing/billing-copy';
import {
  formatCents,
  formatEpochDateTime,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { MockBadge } from '@/components/console/billing/MockBadge';
import type { OrderHistoryState } from '@/components/console/billing/use-billing';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

/** The id of the history heading: "view order history" scrolls to it. */
export const ORDERS_ANCHOR = 'billing-orders-title';

export interface OrderHistoryProps {
  history: OrderHistoryState;
  onContinue: (order: OrderView) => void;
  onCancel: (order: OrderView) => void;
  onReceipt: (order: OrderView) => void;
}

interface RowProps {
  order: OrderView;
  now: number;
  onContinue: (order: OrderView) => void;
  onCancel: (order: OrderView) => void;
  onReceipt: (order: OrderView) => void;
}

/** Status badge plus the small words that explain a late or undelivered payment. */
function StatusCell({ order }: { order: OrderView }): ReactNode {
  const { t } = useI18n();
  const badge = orderBadgeOf(order);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={badge.tone} dot>
          {t(badge.key)}
        </Badge>
        {order.paidLate ? (
          <Badge tone="info" title={t('billing.orders.paidLateHint')}>
            {t('billing.orders.paidLate')}
          </Badge>
        ) : null}
      </div>
      {order.delivery === 'pending_review' ? (
        <p className="max-w-[16rem] text-[11px] leading-4 text-muted">
          {t('billing.orders.pendingReviewHint')}
        </p>
      ) : null}
      {showsLatePaymentHint(order) ? (
        <p className="max-w-[16rem] text-[11px] leading-4 text-muted">
          {t('billing.orders.closedHint')}
        </p>
      ) : null}
    </div>
  );
}

function OrderRow({ order, now, onContinue, onCancel, onReceipt }: RowProps): ReactNode {
  const { t, locale } = useI18n();
  const actions = orderRowActions(order, now);
  const plan = pickLocalized(order.planName, locale);
  return (
    <TableRow hover>
      <TableCell className="mono tabular whitespace-nowrap text-xs text-muted">
        {formatEpochDateTime(order.createdAt)}
      </TableCell>
      <TableCell className="min-w-0 max-w-[14rem]">
        <span className="block truncate text-text">
          {t('billing.order.planTimes', { plan, count: order.periods })}
        </span>
      </TableCell>
      <TableCell align="right" numeric className="mono whitespace-nowrap">
        {formatCents(order.amountCents)}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {order.provider === 'mock' ? (
          <MockBadge />
        ) : (
          <span className="text-xs text-muted">{t(PAY_TYPE_KEYS[order.payType])}</span>
        )}
      </TableCell>
      <TableCell>
        <StatusCell order={order} />
      </TableCell>
      <TableCell align="right">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {actions.canContinue ? (
            <Button
              size="sm"
              variant="secondary"
              aria-label={t('billing.orders.continueAria', { number: order.outTradeNo })}
              onClick={() => {
                onContinue(order);
              }}
            >
              {t('billing.cta.continuePay')}
            </Button>
          ) : null}
          {hasReceipt(order) ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t('billing.orders.receiptAria', { number: order.outTradeNo })}
              onClick={() => {
                onReceipt(order);
              }}
            >
              {t('billing.orders.receipt')}
            </Button>
          ) : null}
          {actions.canCancel ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t('billing.orders.cancelAria', { number: order.outTradeNo })}
              onClick={() => {
                onCancel(order);
              }}
            >
              {t('billing.cta.cancelOrder')}
            </Button>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * The member's order history (spec 9.1): time, plan and length, amount, method, status and -
 * for a pending order - "continue paying" and "cancel". Simulated orders carry the fixed mock
 * mark; failures of the list or of "load more" are reported where they happened.
 */
export function OrderHistory({
  history,
  onContinue,
  onCancel,
  onReceipt,
}: OrderHistoryProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const { orders, loading, error } = history;
  return (
    <Card flush className="overflow-hidden" role="region" aria-labelledby={ORDERS_ANCHOR}>
      <div className="border-b border-border p-4">
        <h3 id={ORDERS_ANCHOR} className="text-base font-semibold leading-6 text-text">
          {t('billing.orders.title')}
        </h3>
        <p className="text-xs leading-5 text-muted">{t('billing.orders.description')}</p>
      </div>
      {error !== null && orders.length === 0 ? (
        <div className="p-4">
          <ErrorState
            title={t('billing.orders.loadFailed')}
            message={describeBillingError(t, error)}
            action={
              <Button size="sm" variant="secondary" onClick={history.refresh}>
                {t('billing.page.retry')}
              </Button>
            }
          />
        </div>
      ) : loading && orders.length === 0 ? (
        <LoadingBlock label={t('billing.orders.loading')} />
      ) : orders.length === 0 ? (
        <EmptyState
          compact
          icon={<ReceiptText size={18} aria-hidden="true" />}
          title={t('billing.orders.emptyTitle')}
          description={t('billing.orders.emptyBody')}
        />
      ) : (
        <Table minWidth={720} caption={t('billing.orders.title')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('billing.orders.colTime')}</TableHead>
              <TableHead>{t('billing.orders.colPlan')}</TableHead>
              <TableHead align="right">{t('billing.orders.colAmount')}</TableHead>
              <TableHead>{t('billing.orders.colMethod')}</TableHead>
              <TableHead>{t('billing.orders.colStatus')}</TableHead>
              <TableHead align="right">{t('billing.orders.colActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <OrderRow
                key={order.id}
                order={order}
                now={now}
                onContinue={onContinue}
                onCancel={onCancel}
                onReceipt={onReceipt}
              />
            ))}
          </TableBody>
        </Table>
      )}
      {history.loadMoreError !== null ? (
        <p role="alert" className="border-t border-border px-4 py-2 text-xs leading-5 text-danger">
          {describeBillingError(t, history.loadMoreError)}
        </p>
      ) : null}
      {history.hasMore ? (
        <div className="flex justify-end border-t border-border px-4 py-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={history.loadMore}
            loading={history.loadingMore}
            loadingLabel={t('common.state.loading')}
          >
            {t('billing.orders.loadMore')}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
