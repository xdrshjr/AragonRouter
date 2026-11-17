'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { capabilityName } from '@/components/console/media/media-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CapabilityBadgeProps {
  /** `RequestLogPublic.capability`; absent on a relay row. */
  capability: string | null | undefined;
}

/**
 * The marker of a media row in the request log: which capability served the call. A relay row
 * carries no capability and renders nothing, so the table is unchanged for them.
 */
export function CapabilityBadge({ capability }: CapabilityBadgeProps): ReactNode {
  const { t } = useI18n();
  if (typeof capability !== 'string' || capability.length === 0) return null;
  const name = capabilityName(t, capability);
  return (
    <Badge tone="info" title={t('media.logs.badgeTitle', { name })} data-capability={capability}>
      {name}
    </Badge>
  );
}
