'use client';

import type { ReactNode } from 'react';
import { Ban, Lock, Wrench } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import type { UnavailableReason } from '@/components/console/capability-types';
import { UNAVAILABLE_COPY_KEYS } from '@/components/console/media/media-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const ICONS: Readonly<Record<UnavailableReason, ReactNode>> = {
  capability_disabled: <Ban size={18} aria-hidden="true" />,
  tier_denied: <Lock size={18} aria-hidden="true" />,
  capability_not_configured: <Wrench size={18} aria-hidden="true" />,
};

export interface UnavailableNoticeProps {
  /** `null` is read as "not set up": a capability the server did not list at all. */
  reason: UnavailableReason | null;
}

/**
 * Stands in for a form whose capability cannot be used.
 *
 * It says why in the member's terms - turned off, not in your plan, not set up yet - and
 * nothing more: no upstream, no credential, no host. The reason alone picks the sentence, so
 * this component has no way to print configuration it was never given (AC-28).
 */
export function UnavailableNotice({ reason }: UnavailableNoticeProps): ReactNode {
  const { t } = useI18n();
  const resolved: UnavailableReason = reason ?? 'capability_not_configured';
  const copy = UNAVAILABLE_COPY_KEYS[resolved];
  return (
    <div
      role="status"
      data-reason={resolved}
      className={cn(
        'flex flex-col items-center gap-2 rounded-card border border-border',
        'bg-surface-2 px-6 py-12 text-center',
      )}
    >
      <span
        className={cn(
          'flex h-10 w-10 items-center justify-center rounded-full border border-border',
          'bg-surface text-muted',
        )}
      >
        {ICONS[resolved]}
      </span>
      <p className="text-sm font-medium text-text">{t(copy.title)}</p>
      <p className="max-w-sm text-xs leading-5 text-muted">{t(copy.body)}</p>
      <p className="text-[11px] leading-4 text-muted">{t('media.unavailable.otherSections')}</p>
    </div>
  );
}
