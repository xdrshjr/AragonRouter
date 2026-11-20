'use client';

import type { ReactNode } from 'react';
import { formatLatency } from '@/components/console/format';
import type { AgentStats } from '@/components/console/intelligence/intelligence-types';
import { Badge } from '@/components/ui/Badge';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PreflightChipProps {
  stats: AgentStats | null;
  /** True while the administrator has preflight selected, so an empty window is still shown. */
  isActive: boolean;
}

/** One line under the stat cards: how long preflight made requests wait (p50 / p95). */
export function PreflightChip({ stats, isActive }: PreflightChipProps): ReactNode {
  const { t } = useI18n();
  const preflight = stats?.preflight;
  if (!preflight || (!isActive && preflight.count === 0)) return null;
  const hasWaits = preflight.count > 0;
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-xs text-muted"
      data-testid="preflight-chip"
    >
      <Badge tone={isActive ? 'brand' : 'neutral'}>{t('intelligence.overview.preflight')}</Badge>
      {hasWaits ? (
        <span className="tabular">
          {t('intelligence.overview.preflightWaits', {
            p50: formatLatency(preflight.p50Ms ?? 0),
            p95: formatLatency(preflight.p95Ms ?? 0),
            count: preflight.count,
            timeouts: preflight.timeouts,
          })}
        </span>
      ) : (
        <span>{t('intelligence.overview.preflightNone')}</span>
      )}
    </div>
  );
}
