'use client';

import type { ReactNode } from 'react';
import { CreditCard } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { PlanId } from '@/components/console/api';
import { PLAN_KEYS, TIER_KEYS } from '@/components/console/billing/billing-copy';
import { readTier } from '@/components/console/users/user-copy';
import type { UserTier } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';

export interface TierReadoutProps {
  tier: UserTier;
  /** The plan the tier comes from, when it is known. */
  planId: PlanId | null;
  /** Open the subscription drawer of this account; omitted when no drawer is mounted. */
  onManage?: () => void;
  disabled?: boolean;
}

/**
 * The account's model tier, read-only (spec 5.4): the tier is a projection of the
 * subscription, so editing it here would be overwritten by the next subscription event. The
 * way to change it is "Manage subscription", which opens the same drawer as the Subscriptions
 * page.
 */
export function TierReadout({
  tier,
  planId,
  onManage,
  disabled = false,
}: TierReadoutProps): ReactNode {
  const { t } = useI18n();
  const known = readTier(tier);
  const tierName = t(TIER_KEYS[known]);
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-text">{t('billing.users.tierLabel')}</p>
      <div
        className={
          'flex flex-wrap items-center justify-between gap-2 rounded-md border ' +
          'border-border bg-surface-2 px-3 py-2'
        }
      >
        <p className="min-w-0 text-sm text-text" data-testid="tier-readout">
          {planId === null
            ? t('billing.users.tierOnly', { tier: tierName })
            : t('billing.users.tierFromPlan', { tier: tierName, plan: t(PLAN_KEYS[planId]) })}
        </p>
        {onManage === undefined ? null : (
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled}
            leftIcon={<CreditCard size={13} aria-hidden="true" />}
            onClick={onManage}
          >
            {t('billing.users.manage')}
          </Button>
        )}
      </div>
      <p className="text-[11px] leading-4 text-muted">{t('billing.users.tierHint')}</p>
    </div>
  );
}
