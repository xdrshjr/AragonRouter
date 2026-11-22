'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import type { PlanId } from '@/components/console/api';
import { PLAN_KEYS, PLAN_TONES } from '@/components/console/billing/billing-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PlanBadgeProps {
  planId: PlanId;
}

/** A plan as a small badge, named in the active language (the id decides the name and tint). */
export function PlanBadge({ planId }: PlanBadgeProps): ReactNode {
  const { t } = useI18n();
  return <Badge tone={PLAN_TONES[planId]}>{t(PLAN_KEYS[planId])}</Badge>;
}
