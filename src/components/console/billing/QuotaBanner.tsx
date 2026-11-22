'use client';

import { useState, type ReactNode } from 'react';
import { OctagonAlert, TriangleAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { CopyButton } from '@/components/ui/CopyButton';
import type { MySubscription, PlanCard } from '@/components/console/api';
import { formatEpochDate, pickLocalized } from '@/components/console/billing/billing-format';
import {
  isQuotaDismissed,
  quotaBannerOf,
  rememberQuotaDismissal,
  type QuotaBannerView,
} from '@/components/console/billing/quota-banner-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface QuotaBannerProps {
  data: MySubscription;
  plans: readonly PlanCard[] | null;
  onUpgrade: () => void;
}

const METER_KEYS: Readonly<Record<QuotaBannerView['meter'], MessageKey>> = {
  requests: 'billing.quota.meterRequests',
  tokens: 'billing.quota.meterTokens',
};

/** The call to action: upgrade, or - on the highest plan - ask an administrator. */
function BannerAction({
  view,
  data,
  onUpgrade,
}: {
  view: QuotaBannerView;
  data: MySubscription;
  onUpgrade: () => void;
}): ReactNode {
  const { t, locale } = useI18n();
  if (!view.isTopTier) {
    return (
      <Button size="sm" variant="secondary" onClick={onUpgrade}>
        {t('billing.quota.upgrade')}
      </Button>
    );
  }
  const info = t('billing.quota.infoText', {
    plan: pickLocalized(data.plan.name, locale),
    meter: t(METER_KEYS[view.meter]),
    date: formatEpochDate(view.resetsAt),
  });
  return <CopyButton value={info} label={t('billing.quota.copyInfo')} size="sm" />;
}

/**
 * The quota banner of the billing page: a warning from 80% (dismissible for the rest of the
 * cycle) and an undismissable danger bar at 100%. Words and an icon carry the level, not only
 * the colour. Dismissal is a per-viewer convenience: storage that is blocked just means the
 * warning comes back.
 */
export function QuotaBanner({ data, plans, onUpgrade }: QuotaBannerProps): ReactNode {
  const { t } = useI18n();
  const view = quotaBannerOf(data, plans);
  const [hidden, setHidden] = useState(false);
  if (view === null || hidden || isQuotaDismissed(view)) return null;
  const isExhausted = view.level === 'exhausted';
  const Icon = isExhausted ? OctagonAlert : TriangleAlert;
  const values = {
    meter: t(METER_KEYS[view.meter]),
    percent: view.percent,
    date: formatEpochDate(view.resetsAt),
  };
  return (
    <div
      role={isExhausted ? 'alert' : 'status'}
      data-level={view.level}
      className={cn(
        'flex flex-wrap items-start gap-x-3 gap-y-2 rounded-md border px-3 py-2.5 text-xs leading-5',
        'text-text',
        isExhausted
          ? 'border-danger/40 bg-[color:var(--danger-soft)]'
          : 'border-warning/40 bg-[color:var(--warning-soft)]',
      )}
    >
      <Icon
        size={14}
        aria-hidden="true"
        className={cn('mt-0.5 shrink-0', isExhausted ? 'text-danger' : 'text-warning')}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p>
          {isExhausted ? t('billing.quota.exhausted', values) : t('billing.quota.warning', values)}
        </p>
        {view.isTopTier ? <p className="text-muted">{t('billing.quota.topTier')}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <BannerAction view={view} data={data} onUpgrade={onUpgrade} />
        {isExhausted ? null : (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('billing.quota.dismiss')}
            onClick={() => {
              rememberQuotaDismissal(view);
              setHidden(true);
            }}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}
