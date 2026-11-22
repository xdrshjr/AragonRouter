'use client';

import type { ReactNode } from 'react';
import { CopyButton } from '@/components/ui/CopyButton';
import type { OrderView } from '@/components/console/api';
import { formatCents, pickLocalized } from '@/components/console/billing/billing-format';
import { useI18n } from '@/i18n/LocaleProvider';

export interface OrderSummaryProps {
  order: OrderView;
}

/**
 * What is being paid: plan and length, the amount in large monospaced figures, and the
 * order number with a copy button (the number is what to quote when asking about a payment).
 */
export function OrderSummary({ order }: OrderSummaryProps): ReactNode {
  const { t, locale } = useI18n();
  return (
    <div className="rounded-md border border-border bg-surface-2 px-3 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium text-text">
          {t('billing.order.planTimes', {
            plan: pickLocalized(order.planName, locale),
            count: order.periods,
          })}
        </p>
        <p className="mono tabular text-xl font-semibold leading-7 text-text" data-testid="amount">
          {formatCents(order.amountCents)}
        </p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] leading-4 text-muted">
        <span>{t('billing.order.number')}</span>
        <span className="mono break-all text-text">{order.outTradeNo}</span>
        <CopyButton
          value={order.outTradeNo}
          ariaLabel={t('billing.order.copyNumber')}
          className="h-6 px-1.5"
        />
      </div>
    </div>
  );
}
