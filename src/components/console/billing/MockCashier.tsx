'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import type { MockOutcome, OrderView } from '@/components/console/api';
import { MockBadge } from '@/components/console/billing/MockBadge';
import { OrderSummary } from '@/components/console/billing/OrderSummary';
import { useMediaQuery } from '@/components/console/use-media-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** How long the "processing" beat lasts before a simulated payment completes. */
export const MOCK_PROCESSING_MS = 1200;

/** Users who ask the system for less motion get the result at once. */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface MockCashierProps {
  order: OrderView;
  busy: boolean;
  /** Finish the order; resolves true once the server accepted the outcome. */
  onSettle: (outcome: MockOutcome) => Promise<boolean>;
  onCancel: () => void;
}

/**
 * The simulated cashier (spec 5.8.1): the order, the fixed "no real charge" mark and three
 * buttons - pay successfully, fail the payment, cancel the order. "Success" shows a 1.2 s
 * "processing" beat, announced politely, and skips it under `prefers-reduced-motion`.
 */
export function MockCashier({ order, busy, onSettle, onCancel }: MockCashierProps): ReactNode {
  const { t } = useI18n();
  const prefersReducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const [processing, setProcessing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  function paySuccessfully(): void {
    if (prefersReducedMotion) {
      void onSettle('success');
      return;
    }
    setProcessing(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      void onSettle('success').then((accepted) => {
        if (!accepted) setProcessing(false);
      });
    }, MOCK_PROCESSING_MS);
  }

  const isLocked = busy || processing;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="label-caps">{t('billing.cashier.title')}</p>
        <MockBadge />
      </div>
      <OrderSummary order={order} />
      <p className="text-xs leading-5 text-muted">{t('billing.cashier.hint')}</p>
      <div aria-live="polite" className="min-h-[1.25rem] text-xs leading-5 text-muted">
        {processing ? (
          <span className="inline-flex items-center gap-1.5">
            <Spinner size={12} label={null} />
            {t('billing.cashier.processing')}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={isLocked} onClick={paySuccessfully}>
          {t('billing.cashier.success')}
        </Button>
        <Button
          variant="secondary"
          disabled={isLocked}
          onClick={() => {
            void onSettle('fail');
          }}
        >
          {t('billing.cashier.fail')}
        </Button>
        <Button variant="ghost" disabled={isLocked} onClick={onCancel}>
          {t('billing.cta.cancelOrder')}
        </Button>
      </div>
    </div>
  );
}
