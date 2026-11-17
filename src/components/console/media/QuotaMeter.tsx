'use client';

import type { ReactNode } from 'react';
import { Progress, type ProgressTone } from '@/components/ui/Progress';
import { cn } from '@/components/ui/cn';
import type {
  CapabilityClientDto,
  CapabilityQuotaDto,
} from '@/components/console/capability-types';
import { CAPABILITY_NAME_KEYS, QUOTA_UNIT_KEYS } from '@/components/console/media/media-copy';
import {
  describeQuota,
  formatResetTime,
  quotaBlock,
  type QuotaBlock,
  type QuotaTone,
  type QuotaView,
} from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Locale, Translate } from '@/i18n/types';

const CHIP_TONES: Readonly<Record<QuotaTone, string>> = {
  ok: 'border-border bg-surface-2 text-text',
  unlimited: 'border-border bg-surface-2 text-text',
  warning: 'border-warning/40 bg-[color:var(--warning-soft)] text-text',
  exhausted: 'border-danger/50 bg-[color:var(--danger-soft)] text-[color:var(--danger-text)]',
};

const BAR_TONES: Readonly<Record<QuotaTone, ProgressTone>> = {
  ok: 'brand',
  unlimited: 'brand',
  warning: 'warning',
  exhausted: 'danger',
};

/** `17 of 20 images`, or `17 images, no limit`. */
export function quotaCountText(t: Translate, quota: CapabilityQuotaDto, view: QuotaView): string {
  const unit = t(QUOTA_UNIT_KEYS[quota.unit]);
  if (view.limit === null) return t('media.quota.unlimited', { used: view.used, unit });
  return t('media.quota.count', { used: view.used, limit: view.limit, unit });
}

/**
 * `Quota resets at 08:00` in the member's own time zone, or `null` when there is nothing to
 * wait for: an unlimited quota never runs out, and an unset instant says nothing.
 */
export function quotaResetText(
  t: Translate,
  locale: Locale,
  quota: CapabilityQuotaDto,
): string | null {
  if (quota.dailyLimit <= 0) return null;
  const time = formatResetTime(quota.resetsAt, locale);
  return time === null ? null : t('media.quota.resetsAt', { time });
}

function toneNote(t: Translate, tone: QuotaTone): string {
  if (tone === 'exhausted') return t('media.quota.srExhausted');
  return tone === 'warning' ? t('media.quota.srWarning') : t('media.quota.srOk');
}

interface QuotaChipProps {
  capability: CapabilityClientDto;
}

/** One capability's usage: its name, the count, a bar - and the state in words, not colour. */
function QuotaChip({ capability }: QuotaChipProps): ReactNode {
  const { t } = useI18n();
  const view = describeQuota(capability.quota);
  const name = t(CAPABILITY_NAME_KEYS[capability.id]);
  const count = quotaCountText(t, capability.quota, view);
  return (
    <li
      className={cn(
        'min-w-0 rounded-md border px-2.5 py-1.5 text-xs leading-4',
        CHIP_TONES[view.tone],
      )}
      data-tone={view.tone}
    >
      <span className="block truncate font-medium">{name}</span>
      <span className="tabular block text-[11px] opacity-90">{count}</span>
      {view.limit === null ? null : (
        <Progress
          className="mt-1"
          value={view.used}
          max={view.limit}
          label={name}
          valueText={count}
          tone={BAR_TONES[view.tone]}
        />
      )}
      <span className="sr-only">{toneNote(t, view.tone)}</span>
    </li>
  );
}

export interface QuotaMeterProps {
  capabilities: readonly CapabilityClientDto[];
}

/**
 * Today's usage per capability, in the page header. A capability the member cannot use has no
 * quota worth showing, so only the available ones appear. The counters all reset together, so
 * the heading says when in the member's own time zone; the hover text keeps the UTC rule it
 * comes from.
 */
export function QuotaMeter({ capabilities }: QuotaMeterProps): ReactNode {
  const { t, locale } = useI18n();
  const shown = capabilities.filter((capability) => capability.available);
  if (shown.length === 0) return null;
  const resetText = shown
    .map((capability) => quotaResetText(t, locale, capability.quota))
    .find((text) => text !== null);
  return (
    <div title={t('media.quota.resets')} className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="label-caps">{t('media.quota.heading')}</p>
        {resetText ? <p className="text-[11px] leading-4 text-muted">{resetText}</p> : null}
      </div>
      <ul
        aria-label={t('media.quota.heading')}
        className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-6"
      >
        {shown.map((capability) => (
          <QuotaChip key={capability.id} capability={capability} />
        ))}
      </ul>
    </div>
  );
}

/** The sentence for a blocked submit, or `null` when the quota allows it. */
export function quotaBlockText(
  t: Translate,
  block: QuotaBlock,
  quota: CapabilityQuotaDto,
  cost: number,
): string | null {
  if (block === 'exhausted') return t('media.quota.exhaustedNote');
  if (block !== 'insufficient') return null;
  const remaining = describeQuota(quota).remaining ?? 0;
  return t('media.quota.insufficientNote', { remaining, cost });
}

export interface QuotaNoteProps {
  quota: CapabilityQuotaDto;
  /** Units the pending submit would spend. */
  cost: number;
}

/**
 * The line under a submit button: today's count, when it resets and - when the quota cannot
 * cover the submit - why the button is disabled. Red text plus words, never colour alone.
 */
export function QuotaNote({ quota, cost }: QuotaNoteProps): ReactNode {
  const { t, locale } = useI18n();
  const view = describeQuota(quota);
  const resetText = quotaResetText(t, locale, quota);
  const blocked = quotaBlockText(t, quotaBlock(quota, cost), quota, cost);
  return (
    <div
      aria-live="polite"
      title={t('media.quota.resets')}
      data-tone={blocked === null ? view.tone : 'exhausted'}
      className="space-y-0.5 text-[11px] leading-4"
    >
      <p className={cn(view.isExhausted ? 'text-[color:var(--danger-text)]' : 'text-muted')}>
        {quotaCountText(t, quota, view)}
        {resetText === null ? null : (
          <>
            <span aria-hidden="true">{' · '}</span>
            {resetText}
          </>
        )}
      </p>
      {blocked === null ? null : (
        <p className="font-medium text-[color:var(--danger-text)]">{blocked}</p>
      )}
    </div>
  );
}
