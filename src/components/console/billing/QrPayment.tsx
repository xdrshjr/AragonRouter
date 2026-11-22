'use client';

import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import type { OrderView, PayInstruction } from '@/components/console/api';
import {
  formatCountdown,
  safeHttpUrl,
} from '@/components/console/billing/billing-format';
import { OrderSummary } from '@/components/console/billing/OrderSummary';
import type { PollingPhase } from '@/components/console/billing/use-order-polling';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

export interface QrPaymentProps {
  order: OrderView;
  pay: Extract<PayInstruction, { kind: 'qr' }>;
  polling: PollingPhase;
  /** A narrow device: the payment link is the main action instead of the fallback. */
  isMobile: boolean;
  onKeepWaiting: () => void;
}

/** The status line, announced politely whenever it changes. */
function PollingNote({
  polling,
  onKeepWaiting,
}: Pick<QrPaymentProps, 'polling' | 'onKeepWaiting'>): ReactNode {
  const { t } = useI18n();
  if (polling === 'timeout' || polling === 'gaveUp') {
    return (
      <div className="space-y-2">
        <p className="text-xs leading-5 text-text">
          {polling === 'timeout' ? t('billing.qr.timeout') : t('billing.qr.checkFailed')}
        </p>
        <Button size="sm" variant="secondary" onClick={onKeepWaiting}>
          {t('billing.qr.keepWaiting')}
        </Button>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Spinner size={12} label={null} />
      {t('billing.qr.waiting')}
    </span>
  );
}

/**
 * The real-payment step: a scannable code, the amount, a countdown to the order's expiry and
 * the gateway link as a fallback. The page keeps asking the server every 3 s (for at most five
 * minutes) and the status line says in words what it is doing. Closing the dialog does not
 * cancel the order - it stays pending and can be resumed from the page.
 */
export function QrPayment({
  order,
  pay,
  polling,
  isMobile,
  onKeepWaiting,
}: QrPaymentProps): ReactNode {
  const { t } = useI18n();
  const now = useNow(1000);
  const image = safeHttpUrl(pay.imgUrl);
  const link = safeHttpUrl(pay.payUrl) ?? safeHttpUrl(pay.qrCodeUrl);
  const remaining = order.expiresAt - now;
  return (
    <div className="space-y-4">
      <OrderSummary order={order} />
      <div className="flex flex-col items-center gap-3">
        {image === null ? (
          <p
            className={
              'rounded-md border border-border bg-surface-2 px-3 py-6 text-center ' +
              'text-xs leading-5 text-muted'
            }
          >
            {t('billing.qr.noImage')}
          </p>
        ) : (
          // A plain <img>: the gateway serves the code as an image and no QR library is needed.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={t('billing.qr.alt')}
            width={192}
            height={192}
            // A white plate keeps the code scannable in the dark theme too.
            className="h-48 w-48 rounded-md border border-border bg-white p-2"
          />
        )}
        <p className="text-xs leading-5 text-muted">{t('billing.qr.scanHint')}</p>
        <p className="mono tabular text-xs text-muted" data-testid="countdown">
          {remaining > 0
            ? t('billing.qr.expiresIn', { time: formatCountdown(remaining) })
            : t('billing.qr.expired')}
        </p>
        {link === null ? null : (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className={
              'inline-flex items-center gap-1.5 text-xs font-medium text-brand ' +
              'underline-offset-2 ' +
              'hover:underline focus-visible:outline focus-visible:outline-2 ' +
              'focus-visible:outline-offset-2 focus-visible:outline-brand' +
              (isMobile ? ' rounded-md border border-brand px-3 py-2 text-sm' : '')
            }
          >
            {t('billing.qr.openLink')}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
      <div aria-live="polite" className="text-center text-xs leading-5 text-muted">
        <PollingNote polling={polling} onKeepWaiting={onKeepWaiting} />
      </div>
      <p className="text-[11px] leading-4 text-muted">{t('billing.qr.paidHint')}</p>
    </div>
  );
}
