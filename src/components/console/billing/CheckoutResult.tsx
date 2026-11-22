'use client';

import type { ReactNode } from 'react';
import { CheckCircle2, CircleSlash, Clock, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { formatEpochDate, pickLocalized } from '@/components/console/billing/billing-format';
import type { CheckoutOutcome, CheckoutState } from '@/components/console/billing/checkout-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface OutcomeCopy {
  icon: LucideIcon;
  tone: string;
  title: MessageKey;
  body: MessageKey;
}

/** Icon, colour and words of each result; the icon differs per outcome, not only the colour. */
const OUTCOMES: Readonly<Record<CheckoutOutcome, OutcomeCopy>> = {
  success: {
    icon: CheckCircle2,
    tone: 'text-brand',
    title: 'billing.result.successTitle',
    body: 'billing.result.successBody',
  },
  failed: {
    icon: XCircle,
    tone: 'text-danger',
    title: 'billing.result.failedTitle',
    body: 'billing.result.failedBody',
  },
  cancelled: {
    icon: CircleSlash,
    tone: 'text-muted',
    title: 'billing.result.cancelledTitle',
    body: 'billing.result.cancelledBody',
  },
  expired: {
    icon: Clock,
    tone: 'text-warning',
    title: 'billing.result.expiredTitle',
    body: 'billing.result.expiredBody',
  },
};

/** The dialog title of a result, shared with the dialog chrome. */
export function resultTitleKey(outcome: CheckoutOutcome): MessageKey {
  return OUTCOMES[outcome].title;
}

export interface CheckoutResultProps {
  state: CheckoutState;
}

/**
 * Step three: what happened. A successful payment names the plan, the new end date and says it
 * is already active; the other outcomes say what to do next (the footer offers it).
 */
export function CheckoutResult({ state }: CheckoutResultProps): ReactNode {
  const { t, locale } = useI18n();
  const outcome = state.outcome ?? 'failed';
  const copy = OUTCOMES[outcome];
  const Icon = copy.icon;
  const order = state.order;
  const end = state.subscription?.periodEnd ?? null;
  return (
    <div role="status" aria-live="polite" className="space-y-3 text-center" data-outcome={outcome}>
      <span
        aria-hidden="true"
        className={
          'mx-auto flex h-11 w-11 items-center justify-center rounded-full border ' +
          'border-border bg-surface-2'
        }
      >
        <Icon size={20} className={cn(copy.tone)} />
      </span>
      <p className="text-base font-semibold leading-6 text-text">{t(copy.title)}</p>
      <p className="mx-auto max-w-sm text-xs leading-5 text-muted">{t(copy.body)}</p>
      {outcome === 'success' && order !== null ? (
        <p
          className={
            'mx-auto max-w-sm rounded-md border border-border bg-surface-2 px-3 py-2 ' +
            'text-xs leading-5 text-text'
          }
        >
          {end === null
            ? t('billing.result.activeNoEnd', { plan: pickLocalized(order.planName, locale) })
            : t('billing.result.activeUntil', {
                plan: pickLocalized(order.planName, locale),
                date: formatEpochDate(end),
              })}
        </p>
      ) : null}
      {outcome === 'failed' && order?.failureReason ? (
        <p className="mono mx-auto max-w-sm break-words text-[11px] leading-4 text-muted">
          {order.failureReason}
        </p>
      ) : null}
    </div>
  );
}
