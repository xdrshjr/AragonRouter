'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/components/ui/cn';
import { PLAN_IDS, type BillingOverview, type PlanId } from '@/components/console/api';
import { PLAN_KEYS } from '@/components/console/billing/billing-copy';
import { formatCents, formatCount } from '@/components/console/billing/billing-format';
import { PaymentHealthCard } from '@/components/console/subscriptions/PaymentHealthCard';
import { RevenueTrend } from '@/components/console/subscriptions/RevenueTrend';
import { useI18n } from '@/i18n/LocaleProvider';

/** Fill of each plan's segment; the legend repeats the counts in words, so colour is a hint. */
const SEGMENT_FILLS: Readonly<Record<PlanId, string>> = {
  free: 'bg-muted',
  basic: 'bg-info',
  advanced: 'bg-brand',
  enterprise: 'bg-warning',
};

export interface OverviewStripProps {
  overview: BillingOverview | null;
  /** The first read has not answered yet. */
  loading: boolean;
  /** Jump to the subscription list filtered to members at their limit. */
  onShowExhausted?: () => void;
}

function Stat({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
}): ReactNode {
  return (
    <Card className="min-w-0 space-y-1.5 p-3">
      <p className="label-caps">{label}</p>
      <div className="mono tabular text-lg font-semibold leading-6 text-text">{children}</div>
      {hint === undefined ? null : <div className="text-[11px] leading-4 text-muted">{hint}</div>}
    </Card>
  );
}

/** The share of paying and free members as one segmented bar plus a legend. */
function SubscribersCard({ overview }: { overview: BillingOverview }): ReactNode {
  const { t } = useI18n();
  const total = PLAN_IDS.reduce((sum, id) => sum + overview.subscribersByPlan[id], 0);
  return (
    <Card className="min-w-0 space-y-2 p-3">
      <p className="label-caps">{t('billing.admin.overview.subscribers')}</p>
      <div
        role="img"
        aria-label={t('billing.admin.overview.subscribers')}
        className="flex h-2 w-full overflow-hidden rounded-full bg-surface-2"
      >
        {PLAN_IDS.map((id) => {
          const count = overview.subscribersByPlan[id];
          return count === 0 || total === 0 ? null : (
            <span
              key={id}
              className={cn('h-full', SEGMENT_FILLS[id])}
              style={{ width: `${(count / total) * 100}%` }}
            />
          );
        })}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted">
        {PLAN_IDS.map((id) => (
          <li key={id} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-sm', SEGMENT_FILLS[id])} />
              {t(PLAN_KEYS[id])}
            </span>
            <span className="mono tabular text-text">
              {formatCount(overview.subscribersByPlan[id])}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Members who have used up a plan limit; the count opens the pre-filtered list. */
function ExhaustedCard({
  count,
  onShow,
}: {
  count: number;
  onShow?: () => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Stat
      label={t('billing.health.exhaustedTitle')}
      hint={count === 0 ? t('billing.health.exhaustedNone') : t('billing.health.exhaustedHint')}
    >
      {count > 0 && onShow !== undefined ? (
        <button
          type="button"
          onClick={onShow}
          aria-label={t('billing.health.exhaustedOpen', { count })}
          className={
            'rounded text-brand underline-offset-2 hover:underline ' +
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand'
          }
        >
          {formatCount(count)}
        </button>
      ) : (
        formatCount(count)
      )}
    </Stat>
  );
}

/**
 * The four numbers an administrator checks first (spec 9.2): who is on which plan, what was
 * paid in the last 30 days (real and simulated money shown apart, never summed), what is
 * waiting, and what ends within a week.
 */
export function OverviewStrip({
  overview,
  loading,
  onShowExhausted,
}: OverviewStripProps): ReactNode {
  const { t } = useI18n();
  if (overview === null) {
    return (
      <p role="status" className="text-xs text-muted">
        {loading ? t('billing.admin.overview.loading') : t('billing.admin.overview.unavailable')}
      </p>
    );
  }
  return (
    <section
      aria-label={t('billing.admin.overview.title')}
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
    >
      <SubscribersCard overview={overview} />
      <Stat
        label={t('billing.admin.overview.revenue')}
        hint={t('billing.admin.overview.paidOrders', { count: overview.revenue30d.paidOrders })}
      >
        <span className="block">{formatCents(overview.revenue30d.realCents)}</span>
        <span className="block text-xs font-normal text-muted">
          {t('billing.admin.overview.simulated', {
            amount: formatCents(overview.revenue30d.mockCents),
          })}
        </span>
      </Stat>
      <Stat
        label={t('billing.admin.overview.pending')}
        hint={
          overview.ordersNeedingAttention > 0 ? (
            <span className="font-medium text-[color:var(--danger-text)]">
              {t('billing.admin.overview.needsAttention', {
                count: overview.ordersNeedingAttention,
              })}
            </span>
          ) : (
            t('billing.admin.overview.nothingStuck')
          )
        }
      >
        {formatCount(overview.pendingOrders)}
      </Stat>
      <Stat
        label={t('billing.admin.overview.expiring')}
        hint={t('billing.admin.overview.noSubscription', {
          count: overview.usersWithoutSubscription,
        })}
      >
        {formatCount(overview.expiringIn7d)}
      </Stat>
      <PaymentHealthCard overview={overview} />
      <ExhaustedCard count={overview.health.exhaustedMembers} onShow={onShowExhausted} />
      <RevenueTrend series={overview.series30d} />
    </section>
  );
}
