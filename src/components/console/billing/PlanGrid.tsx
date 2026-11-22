'use client';

import { forwardRef, useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { Select } from '@/components/ui/Select';
import type { MySubscription, PlanCard, PlanId } from '@/components/console/api';
import {
  resolvePlanCta,
  type PlanCta,
  type PlanCtaContext,
} from '@/components/console/billing/billing-copy';
import {
  formatCents,
  pickFeatures,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { PERIOD_CHOICES } from '@/components/console/billing/checkout-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Locale, Translate } from '@/i18n/types';

export interface PlanGridProps {
  plans: readonly PlanCard[];
  data: MySubscription;
  periods: number;
  onPeriodsChange: (periods: number) => void;
  onSelect: (planId: PlanId, periods: number) => void;
}

interface PlanCardViewProps {
  plan: PlanCard;
  cta: PlanCta;
  periods: number;
  locale: Locale;
  onSelect: (planId: PlanId) => void;
}

/** `¥0.60 for 3 periods`, shown only when more than one period is chosen. */
function totalText(t: Translate, plan: PlanCard, periods: number): string | null {
  if (periods <= 1 || !plan.purchasable) return null;
  return t('billing.grid.total', {
    total: formatCents(plan.priceCents * periods),
    count: periods,
  });
}

interface CtaAreaProps {
  plan: PlanCard;
  cta: PlanCta;
  noteId: string;
  onSelect: (planId: PlanId) => void;
}

/** The button (or the reason there is none) at the foot of a card. */
function CtaArea({ plan, cta, noteId, onSelect }: CtaAreaProps): ReactNode {
  const { t } = useI18n();
  if (cta.kind === 'current') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand" dot>
          {t('billing.grid.currentBadge')}
        </Badge>
        {cta.canRenew ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onSelect(plan.id);
            }}
          >
            {t('billing.cta.renew')}
          </Button>
        ) : null}
      </div>
    );
  }
  if (cta.kind === 'blocked') {
    return (
      <div className="space-y-1.5">
        <Button
          variant="secondary"
          size="sm"
          aria-disabled="true"
          aria-describedby={noteId}
          className="cursor-not-allowed opacity-60"
          onClick={(event) => {
            event.preventDefault();
          }}
        >
          {t('billing.grid.notAvailable')}
        </Button>
        <p id={noteId} className="text-[11px] leading-4 text-muted">
          {t('billing.grid.downgradeBlocked')}
        </p>
      </div>
    );
  }
  if (cta.kind === 'unavailable') {
    return <p className="text-[11px] leading-4 text-muted">{t('billing.grid.notPurchasable')}</p>;
  }
  return (
    <Button
      variant={cta.kind === 'upgrade' || plan.highlight ? 'primary' : 'secondary'}
      size="sm"
      onClick={() => {
        onSelect(plan.id);
      }}
    >
      {cta.kind === 'upgrade' ? t('billing.cta.upgrade') : t('billing.cta.buy')}
    </Button>
  );
}

function PlanCardView({ plan, cta, periods, locale, onSelect }: PlanCardViewProps): ReactNode {
  const { t } = useI18n();
  const noteId = useId();
  const isCurrent = cta.kind === 'current';
  const total = totalText(t, plan, periods);
  return (
    <li
      data-plan={plan.id}
      data-current={isCurrent ? 'true' : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-card border bg-surface p-4',
        // A full-strength ring: `ring-brand/25` cannot alpha a CSS variable and emits no CSS.
        isCurrent ? 'border-brand ring-1 ring-brand' : 'border-border',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="min-w-0 truncate text-sm font-semibold leading-5 text-text">
          {pickLocalized(plan.name, locale)}
        </h4>
        {plan.highlight ? <Badge tone="info">{t('billing.grid.recommended')}</Badge> : null}
      </div>
      <p className="min-h-[2.5rem] text-xs leading-5 text-muted">
        {pickLocalized(plan.description, locale)}
      </p>
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="mono tabular text-xl font-semibold leading-7 text-text">
          {formatCents(plan.priceCents)}
        </span>
        <span className="text-xs text-muted">
          {plan.purchasable
            ? t('billing.grid.perPeriod', { days: plan.periodDays })
            : t('billing.grid.freeLabel')}
        </span>
      </p>
      {total === null ? null : <p className="mono tabular -mt-2 text-[11px] text-muted">{total}</p>}
      <ul className="flex-1 space-y-1.5 border-t border-border pt-3">
        {pickFeatures(plan, locale).map((feature) => (
          <li key={feature} className="flex items-start gap-2 text-xs leading-5 text-text">
            <Check size={13} aria-hidden="true" className="mt-1 shrink-0 text-brand" />
            <span className="min-w-0">{feature}</span>
          </li>
        ))}
      </ul>
      <CtaArea plan={plan} cta={cta} noteId={noteId} onSelect={onSelect} />
    </li>
  );
}

/**
 * The four plan cards (spec 9.1): price, a line of copy, the limits as a checklist and one
 * button whose wording follows what buying that plan would be - buy, renew or upgrade. A plan
 * the member cannot move to (a downgrade inside a paid period) says why, in text.
 */
export const PlanGrid = forwardRef<HTMLElement, PlanGridProps>(function PlanGrid(
  { plans, data, periods, onPeriodsChange, onSelect },
  ref,
) {
  const { t, locale } = useI18n();
  const selectId = useId();
  const context: PlanCtaContext = {
    currentPlanId: data.plan.id,
    currentPriceCents: data.plan.priceCents,
    actions: data.actions,
  };
  const options = PERIOD_CHOICES.map((value) => ({
    value: String(value),
    label: t('billing.grid.periodOption', { count: value }),
  }));
  return (
    <section
      id="billing-plans"
      ref={ref}
      tabIndex={-1}
      aria-labelledby={`${selectId}-title`}
      className="space-y-3 focus:outline-none"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id={`${selectId}-title`} className="text-base font-semibold leading-6 text-text">
            {t('billing.grid.title')}
          </h3>
          <p className="text-xs leading-5 text-muted">{t('billing.grid.description')}</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={selectId} className="text-xs text-muted">
            {t('billing.grid.periodLabel')}
          </label>
          <Select
            id={selectId}
            block={false}
            className="w-32"
            value={String(periods)}
            options={options}
            onChange={(event) => {
              onPeriodsChange(Number(event.target.value));
            }}
          />
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => (
          <PlanCardView
            key={plan.id}
            plan={plan}
            cta={resolvePlanCta(plan, context)}
            periods={periods}
            locale={locale}
            onSelect={(planId) => {
              onSelect(planId, periods);
            }}
          />
        ))}
      </ul>
    </section>
  );
});
