'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { useAuth } from '@/components/auth/auth-context';
import {
  displayStatusOf,
  type DisplayStatus,
} from '@/components/console/billing/billing-copy';
import { pickLocalized } from '@/components/console/billing/billing-format';
import { quotaLevelOf } from '@/components/console/billing/quota-banner-state';
import { useMySubscription } from '@/components/console/billing/use-billing';
import { CONSOLE_BASE_PATH } from '@/components/console/nav';
import { useI18n } from '@/i18n/LocaleProvider';

/** Where the chip leads: the member's own billing page. */
export const PLAN_CHIP_HREF = `${CONSOLE_BASE_PATH}/billing`;

const CHIP_TONES: Readonly<Record<DisplayStatus, BadgeTone>> = {
  active: 'brand',
  free: 'neutral',
  expiring: 'warning',
  expired: 'danger',
};

/**
 * The plan badge in the top bar (spec 9.4): the member's plan name, a link to `/console/billing`.
 *
 * The free plan wears a neutral badge and says "Upgrade"; a plan that ends within three days
 * turns warning (the words say so too, not only the colour). It renders for a signed-in
 * `member` only: an administrator already carries the role badge and is not billable, so the
 * chip neither shows nor requests anything for one, and a guest has nothing to show.
 */
export function PlanChip(): ReactNode {
  const auth = useAuth();
  const isMember = auth.status === 'authenticated' && auth.user !== null && !auth.isAdmin;
  const { subscription } = useMySubscription(isMember);
  const { t, locale } = useI18n();
  if (!isMember || subscription === null) return null;

  const status = displayStatusOf(subscription.subscription);
  const days = subscription.subscription.daysLeft;
  const isUrgent = status === 'expiring' && days !== null && days <= 3;
  const name = pickLocalized(subscription.plan.name, locale);
  const quota = quotaLevelOf(subscription);
  const label =
    quota === null
      ? t('billing.chip.aria', { plan: name })
      : `${t('billing.chip.aria', { plan: name })}, ${t(
          quota === 'exhausted' ? 'billing.chip.quotaExhausted' : 'billing.chip.quotaWarning',
        )}`;
  const hint =
    status === 'free'
      ? t('billing.chip.upgrade')
      : isUrgent
        ? t('billing.chip.endsSoon')
        : null;
  return (
    <Link
      href={PLAN_CHIP_HREF}
      aria-label={label}
      title={label}
      className={
        'inline-flex rounded focus-visible:outline focus-visible:outline-2 ' +
        'focus-visible:outline-offset-2 focus-visible:outline-brand'
      }
    >
      <Badge tone={isUrgent ? 'warning' : CHIP_TONES[status]} dot>
        <span className="max-w-[7rem] truncate">{name}</span>
        {hint === null ? null : <span className="font-normal">{hint}</span>}
        {quota === null ? null : (
          <span
            aria-hidden="true"
            data-quota={quota}
            className={
              'h-2 w-2 shrink-0 rounded-full ring-2 ring-surface ' +
              (quota === 'exhausted' ? 'bg-danger' : 'bg-warning')
            }
          />
        )}
        <ArrowUpRight size={11} aria-hidden="true" />
      </Badge>
    </Link>
  );
}
