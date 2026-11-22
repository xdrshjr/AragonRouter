'use client';

import type { ReactNode } from 'react';
import { BellRing, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/components/ui/cn';
import type { MySubscription } from '@/components/console/api';
import {
  STATUS_KEYS,
  STATUS_TONES,
  TIER_KEYS,
  displayStatusOf,
  reminderOf,
  type ExpiryReminder,
} from '@/components/console/billing/billing-copy';
import {
  formatEpochDate,
  formatMultiplier,
  formatTokenCount,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { describeUsage } from '@/components/console/billing/usage-meter-state';
import { UsageMeter } from '@/components/console/billing/UsageMeter';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

export interface CurrentPlanCardProps {
  data: MySubscription;
  onRenew: () => void;
  onUpgrade: () => void;
  onCancel: () => void;
}

/** The sentence under the plan name: when it ends, or why it never does. */
export function periodText(t: Translate, data: MySubscription): string {
  const { subscription } = data;
  if (subscription.status === 'free') return t('billing.current.freeForever');
  if (subscription.periodEnd === null) return t('billing.current.noExpiry');
  const date = formatEpochDate(subscription.periodEnd);
  return subscription.daysLeft === null
    ? t('billing.current.endsOn', { date })
    : t('billing.current.endsOnDays', { date, count: subscription.daysLeft });
}

function reminderText(t: Translate, reminder: NonNullable<ExpiryReminder>, end: string): string {
  return reminder.days === 0
    ? t('billing.reminder.today')
    : t('billing.reminder.endsOn', { date: end });
}

interface ReminderBarProps {
  reminder: NonNullable<ExpiryReminder>;
  periodEnd: number | null;
}

/** "Your plan ends on ..." - info within 7 days, warning within 3; words as well as colour. */
function ReminderBar({ reminder, periodEnd }: ReminderBarProps): ReactNode {
  const { t } = useI18n();
  const isWarning = reminder.tone === 'warning';
  const Icon = isWarning ? TriangleAlert : BellRing;
  return (
    <div
      role="status"
      data-tone={reminder.tone}
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-5 text-text',
        isWarning
          ? 'border-warning/40 bg-[color:var(--warning-soft)]'
          : 'border-info/40 bg-[color:var(--info-soft)]',
      )}
    >
      <Icon
        size={14}
        aria-hidden="true"
        className={cn('mt-0.5 shrink-0', isWarning ? 'text-warning' : 'text-info')}
      />
      <span>{reminderText(t, reminder, formatEpochDate(periodEnd))}</span>
    </div>
  );
}

/** Whether the request or token meter is at its limit, which earns the "used up" notice. */
export function isQuotaExhausted(data: MySubscription): boolean {
  const requests = describeUsage(data.usage.requests, data.limits.requests);
  const tokens = describeUsage(
    data.usage.inputTokens + data.usage.outputTokens,
    data.limits.tokens,
  );
  return requests.level === 'exhausted' || tokens.level === 'exhausted';
}

/** One small fact (rate limit, media multiplier, model tier) under the meters. */
function Fact({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="min-w-0 rounded-md border border-border bg-surface-2 px-2.5 py-1.5">
      <dt className="text-[11px] leading-4 text-muted">{label}</dt>
      <dd className="mono tabular truncate text-xs font-medium text-text">{value}</dd>
    </div>
  );
}

/**
 * The "where do I stand" card (spec 9.1): plan name and status, when it ends, three usage
 * meters, the smaller limits, and the next sensible action.
 */
export function CurrentPlanCard({
  data,
  onRenew,
  onUpgrade,
  onCancel,
}: CurrentPlanCardProps): ReactNode {
  const { t, locale } = useI18n();
  const status = displayStatusOf(data.subscription);
  const reminder = reminderOf(data.subscription);
  const { limits, usage, actions } = data;
  const tokens = usage.inputTokens + usage.outputTokens;
  const resetDate = formatEpochDate(usage.resetsAt);
  const rpm = limits.rpm === 0 ? t('billing.meter.unlimited') : String(limits.rpm);
  return (
    <Card role="region" aria-labelledby="billing-current-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="label-caps">{t('billing.current.eyebrow')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h3 id="billing-current-title" className="text-lg font-semibold leading-7 text-text">
              {pickLocalized(data.plan.name, locale)}
            </h3>
            <Badge tone={STATUS_TONES[status]} dot>
              {t(STATUS_KEYS[status])}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs leading-5 text-muted">{periodText(t, data)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions.canRenew ? (
            <Button variant="primary" size="sm" onClick={onRenew}>
              {t('billing.cta.renew')}
            </Button>
          ) : null}
          {actions.canUpgradeTo.length > 0 ? (
            <Button
              variant={actions.canRenew ? 'secondary' : 'primary'}
              size="sm"
              onClick={onUpgrade}
            >
              {t('billing.cta.upgrade')}
            </Button>
          ) : null}
          {actions.canCancel ? (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              {t('billing.cta.cancelSubscription')}
            </Button>
          ) : null}
        </div>
      </div>

      {reminder === null ? null : (
        <ReminderBar reminder={reminder} periodEnd={data.subscription.periodEnd} />
      )}
      {isQuotaExhausted(data) ? (
        <p
          role="status"
          className={
            'rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 ' +
            'text-xs leading-5 text-text'
          }
        >
          {t('billing.current.quotaExceeded', { date: resetDate })}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-3">
        <UsageMeter
          label={t('billing.meter.requests')}
          used={usage.requests}
          limit={limits.requests}
        />
        <UsageMeter
          label={t('billing.meter.tokens')}
          used={tokens}
          limit={limits.tokens}
          format={formatTokenCount}
        />
        <UsageMeter label={t('billing.meter.keys')} used={usage.activeKeys} limit={limits.keys} />
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fact label={t('billing.meter.rpm')} value={rpm} />
        <Fact label={t('billing.meter.media')} value={formatMultiplier(limits.mediaQuotaPct)} />
        <Fact label={t('billing.meter.tier')} value={t(TIER_KEYS[data.plan.tier])} />
        <Fact label={t('billing.meter.resets')} value={resetDate} />
      </dl>
      {data.subscription.status === 'free' ? (
        <p className="text-[11px] leading-4 text-muted">{t('billing.current.freeResetNote')}</p>
      ) : null}
    </Card>
  );
}
