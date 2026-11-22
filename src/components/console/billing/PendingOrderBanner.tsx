'use client';

import type { ReactNode } from 'react';
import { Hourglass } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { OrderView } from '@/components/console/api';
import { formatCents, pickLocalized } from '@/components/console/billing/billing-format';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PendingOrderBannerProps {
  order: OrderView;
  onContinue: () => void;
  onCancel: () => void;
}

/**
 * The reminder that survives a page reload: an order is still waiting for payment, with the
 * two things to do about it. Closing the checkout never loses an order, and this is where it
 * comes back.
 */
export function PendingOrderBanner({
  order,
  onContinue,
  onCancel,
}: PendingOrderBannerProps): ReactNode {
  const { t, locale } = useI18n();
  return (
    <div
      role="status"
      className={
        'flex flex-wrap items-center justify-between gap-3 rounded-md border border-info/40 ' +
        'bg-[color:var(--info-soft)] px-3 py-2.5'
      }
    >
      <div className="flex min-w-0 items-start gap-2 text-xs leading-5 text-text">
        <Hourglass size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-info" />
        <span>
          {t('billing.pending.body', {
            plan: pickLocalized(order.planName, locale),
            amount: formatCents(order.amountCents),
          })}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" onClick={onContinue}>
          {t('billing.cta.continuePay')}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('billing.cta.cancelOrder')}
        </Button>
      </div>
    </div>
  );
}
