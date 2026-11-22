'use client';

import type { ReactNode } from 'react';
import { Progress } from '@/components/ui/Progress';
import { formatCount } from '@/components/console/billing/billing-format';
import { describeUsage } from '@/components/console/billing/usage-meter-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface MiniUsageProps {
  used: number;
  /** `0` means no limit. */
  limit: number;
}

/** A table-sized usage readout (`7,420 / 50,000` over a thin bar) with the meter's tones. */
export function MiniUsage({ used, limit }: MiniUsageProps): ReactNode {
  const { t } = useI18n();
  const view = describeUsage(used, limit);
  const text =
    view.limit === null
      ? t('billing.meter.unlimitedValue', { used: formatCount(view.used) })
      : t('billing.meter.ofLimit', {
          used: formatCount(view.used),
          limit: formatCount(view.limit),
        });
  return (
    <div className="space-y-1" data-level={view.level}>
      <p className="mono tabular text-[11px] leading-4 text-text">{text}</p>
      {view.limit === null ? null : (
        <Progress
          value={view.used}
          max={view.limit}
          label={t('billing.meter.requests')}
          valueText={text}
          tone={view.tone}
        />
      )}
    </div>
  );
}
