'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ChoiceGroup } from '@/components/console/media/ChoiceGroup';
import type { PaymentInfo, PayType, PlanCard } from '@/components/console/api';
import { ACTION_KEYS, PAY_TYPE_KEYS } from '@/components/console/billing/billing-copy';
import {
  formatCents,
  formatEpochDate,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import {
  PERIOD_CHOICES,
  effectivePayType,
  type CheckoutState,
} from '@/components/console/billing/checkout-state';
import { MockBadge } from '@/components/console/billing/MockBadge';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CheckoutConfirmStepProps {
  plan: PlanCard | null;
  state: CheckoutState;
  payment: PaymentInfo;
  onPeriodsChange: (periods: number) => void;
  onPayTypeChange: (payType: PayType) => void;
}

function Row({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-xs leading-5">
      <dt className="text-muted">{label}</dt>
      <dd className="mono tabular min-w-0 text-right text-text">{children}</dd>
    </div>
  );
}

/** The price lines of the quote, or the reason there are none yet. */
function QuoteLines({ state }: { state: CheckoutState }): ReactNode {
  const { t } = useI18n();
  const quote = state.quote;
  if (quote.status === 'error') {
    return (
      <p role="alert" className="text-xs leading-5 text-danger">
        {quote.message}
      </p>
    );
  }
  if (quote.status !== 'ready') {
    return (
      <p role="status" className="text-xs leading-5 text-muted">
        {t('billing.checkout.quoteLoading')}
      </p>
    );
  }
  const { quote: value } = quote;
  return (
    <dl className="divide-y divide-border">
      <Row label={t('billing.checkout.type')}>
        <Badge tone="neutral">{t(ACTION_KEYS[value.action])}</Badge>
      </Row>
      <Row label={t('billing.checkout.listPrice')}>{formatCents(value.listCents)}</Row>
      {value.creditCents > 0 ? (
        <Row label={t('billing.checkout.credit')}>{`−${formatCents(value.creditCents)}`}</Row>
      ) : null}
      <Row label={t('billing.checkout.newEnd')}>{formatEpochDate(value.newPeriodEnd)}</Row>
      <div className="flex items-baseline justify-between gap-3 pt-2.5">
        <dt className="text-sm font-medium text-text">{t('billing.checkout.payable')}</dt>
        <dd
          className="mono tabular text-xl font-semibold leading-7 text-text"
          aria-live="polite"
          data-testid="payable"
        >
          {formatCents(value.payableCents)}
        </dd>
      </div>
    </dl>
  );
}

/**
 * Step one of checkout: which plan, for how long, what it costs and - in real-payment mode -
 * which channel. In simulated mode the fixed mock badge says nothing will be charged.
 */
export function CheckoutConfirmStep({
  plan,
  state,
  payment,
  onPeriodsChange,
  onPayTypeChange,
}: CheckoutConfirmStepProps): ReactNode {
  const { t, locale } = useI18n();
  const options = PERIOD_CHOICES.map((value) => ({
    value: String(value),
    label: t('billing.grid.periodOption', { count: value }),
  }));
  const channels = payment.channels.map((channel) => ({
    value: channel,
    content: t(PAY_TYPE_KEYS[channel]),
  }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="label-caps">{t('billing.checkout.plan')}</p>
          <p className="truncate text-base font-semibold leading-6 text-text">
            {plan === null ? state.planId : pickLocalized(plan.name, locale)}
          </p>
        </div>
        {payment.mode === 'mock' ? <MockBadge /> : null}
      </div>
      <Field label={t('billing.checkout.duration')}>
        <Select
          value={String(state.periods)}
          options={options}
          disabled={state.busy}
          onChange={(event) => {
            onPeriodsChange(Number(event.target.value));
          }}
        />
      </Field>
      {payment.mode === 'zpay' && channels.length > 0 ? (
        <ChoiceGroup
          label={t('billing.checkout.channel')}
          value={effectivePayType(state.payType, payment.channels)}
          options={channels}
          onChange={onPayTypeChange}
          columnsClass="grid-cols-2"
          disabled={state.busy}
          compact
        />
      ) : null}
      <div className="rounded-md border border-border bg-surface-2 px-3 py-2.5">
        <QuoteLines state={state} />
      </div>
    </div>
  );
}
