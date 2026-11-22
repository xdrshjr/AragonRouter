'use client';

import type { ReactNode } from 'react';
import { Progress } from '@/components/ui/Progress';
import { cn } from '@/components/ui/cn';
import { formatCount } from '@/components/console/billing/billing-format';
import {
  describeUsage,
  type UsageLevel,
  type UsageView,
} from '@/components/console/billing/usage-meter-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

/** The state in words, so colour is never the only carrier of "you are close to the limit". */
const LEVEL_NOTE_KEYS: Readonly<Record<UsageLevel, MessageKey>> = {
  ok: 'billing.meter.srOk',
  warning: 'billing.meter.srWarning',
  exhausted: 'billing.meter.srExhausted',
  unlimited: 'billing.meter.srUnlimited',
};

/** Text colour of the "used / limit" figure per level (the bar carries the same tone). */
const LEVEL_TEXT: Readonly<Record<UsageLevel, string>> = {
  ok: 'text-text',
  warning: 'text-warning',
  exhausted: 'text-[color:var(--danger-text)]',
  unlimited: 'text-text',
};

/** `7,420 / 50,000`, or `7,420 · no limit`. */
export function usageValueText(
  t: Translate,
  view: UsageView,
  format: (value: number) => string,
): string {
  if (view.limit === null) return t('billing.meter.unlimitedValue', { used: format(view.used) });
  return t('billing.meter.ofLimit', { used: format(view.used), limit: format(view.limit) });
}

/** The exact figures for the tooltip, `7,420 / 50,000` (just the count when unlimited). */
function exactTitle(view: UsageView, format: (value: number) => string): string {
  return view.limit === null
    ? format(view.used)
    : `${format(view.used)} / ${format(view.limit)}`;
}

export interface UsageMeterProps {
  /** Already translated name of what is counted ("Requests"). */
  label: string;
  used: number;
  /** `0` means no limit. */
  limit: number;
  /** How a count becomes text; whole numbers with separators by default. */
  format?: (value: number) => string;
  /** The exact figure for the tooltip when `format` abbreviates it. */
  exactFormat?: (value: number) => string;
}

/**
 * One usage meter: the name, `used / limit` in monospaced figures, a progress bar and what is
 * left. Under 80% the bar is neutral, from 80% it warns, at 100% it is danger; the same state
 * is also spoken (`aria-valuetext`, a visually hidden note), so no signal rides on colour
 * alone. An unlimited meter shows a dashed empty track instead of a misleading 0% bar.
 */
export function UsageMeter({
  label,
  used,
  limit,
  format = formatCount,
  exactFormat = formatCount,
}: UsageMeterProps): ReactNode {
  const { t } = useI18n();
  const view = describeUsage(used, limit);
  const valueText = usageValueText(t, view, format);
  const note = t(LEVEL_NOTE_KEYS[view.level]);
  return (
    <div className="min-w-0 space-y-1.5" data-level={view.level}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-xs font-medium text-text">{label}</span>
        <span
          className={cn('mono tabular shrink-0 text-xs', LEVEL_TEXT[view.level])}
          title={exactTitle(view, exactFormat)}
        >
          {valueText}
        </span>
      </div>
      {view.limit === null ? (
        <div
          role="img"
          aria-label={`${label}: ${valueText}`}
          className="h-1.5 w-full rounded-full border border-dashed border-border-strong"
        />
      ) : (
        <Progress
          value={view.used}
          max={view.limit}
          label={label}
          valueText={`${valueText}, ${note}`}
          tone={view.tone}
        />
      )}
      <p className="flex flex-wrap items-center gap-x-2 text-[11px] leading-4 text-muted">
        {view.remaining === null ? (
          <span>{t('billing.meter.unlimited')}</span>
        ) : (
          <span className="tabular">
            {t('billing.meter.remaining', { count: format(view.remaining) })}
          </span>
        )}
        {view.level === 'warning' || view.level === 'exhausted' ? (
          <span
            className={cn(
              'font-medium',
              view.level === 'exhausted' ? 'text-[color:var(--danger-text)]' : 'text-warning',
            )}
          >
            {note}
          </span>
        ) : (
          <span className="sr-only">{note}</span>
        )}
      </p>
    </div>
  );
}
