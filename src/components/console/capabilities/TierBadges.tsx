'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import type { TierGrants } from '@/components/console/capability-types';
import { USER_TIERS } from '@/components/console/capability-types';
import { TIER_KEYS, TIER_SHORT_KEYS } from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface TierBadgesProps {
  grants: TierGrants;
  /** The capability's name, for the button's accessible name. */
  capabilityName: string;
  onOpen: () => void;
}

/**
 * Three mini badges, one per tier: solid means the tier may call the capability. The whole
 * group is one button that opens the tier dialog, and each badge carries its tier and verdict
 * as text for assistive technology (never colour alone).
 */
export function TierBadges({ grants, capabilityName, onOpen }: TierBadgesProps): ReactNode {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('capability.tier.open', { name: capabilityName })}
      className={cn(
        'inline-flex items-center gap-1 rounded',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
        'focus-visible:outline-brand',
      )}
    >
      {USER_TIERS.map((tier) => {
        const isOpen = grants[tier];
        const verdict = t(isOpen ? 'capability.tier.allowed' : 'capability.tier.denied');
        return (
          <Badge
            key={tier}
            tone={isOpen ? 'brand' : 'neutral'}
            mono
            className={isOpen ? 'font-semibold' : 'line-through'}
            title={`${t(TIER_KEYS[tier])}: ${verdict}`}
          >
            <span aria-hidden="true">{t(TIER_SHORT_KEYS[tier])}</span>
            <span className="sr-only">
              {t(TIER_KEYS[tier])}: {verdict}
            </span>
          </Badge>
        );
      })}
    </button>
  );
}
