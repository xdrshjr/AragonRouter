'use client';

import type { ReactNode } from 'react';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ActivationBannerProps {
  /**
   * Whether the skill layer would inject anything right now. `null` means "not known yet"
   * (a member before the first row arrives), which renders nothing.
   */
  layerOn: boolean | null;
  isAdmin: boolean;
  /** Administrator only: switch the layer on from here. */
  onEnable?: () => void;
  enabling?: boolean;
  /** True when the library is empty, which changes the explanation to the mechanism. */
  isEmpty: boolean;
}

/**
 * The one line an operator needs before reading the list: is the layer on, and if not, why.
 *
 * A member cannot switch it on (the master switch belongs to the administrator), so their
 * banner explains the mechanism and goes quiet; an administrator gets the button, because
 * "nothing is happening and the fix is one click away" must not require a detour through the
 * settings tab.
 */
export function ActivationBanner({
  layerOn,
  isAdmin,
  onEnable,
  enabling = false,
  isEmpty,
}: ActivationBannerProps): ReactNode {
  const { t } = useI18n();
  if (layerOn === null) return null;

  if (layerOn) {
    return (
      <div
        role="status"
        className="flex items-start gap-2 rounded-md border border-brand/40 bg-[color:var(--brand-soft)] px-3 py-2"
      >
        <ShieldCheck size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
        <p className="text-xs leading-5 text-text">{t('skill.banner.onBody')}</p>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2"
    >
      <div className="flex min-w-0 items-start gap-2">
        <TriangleAlert size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
        <div className="min-w-0">
          <p className="text-xs font-medium leading-5 text-text">{t('skill.banner.offTitle')}</p>
          <p className="text-xs leading-5 text-muted">
            {isAdmin ? t('skill.banner.offAdmin') : t('skill.banner.offMember')}
          </p>
          {isEmpty ? (
            <p className="mt-0.5 text-[11px] leading-4 text-muted">{t('skill.banner.offEmpty')}</p>
          ) : null}
        </div>
      </div>
      {isAdmin && onEnable ? (
        <Button size="sm" variant="secondary" loading={enabling} onClick={onEnable}>
          {t('skill.banner.enable')}
        </Button>
      ) : null}
    </div>
  );
}
