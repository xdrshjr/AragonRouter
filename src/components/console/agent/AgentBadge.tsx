'use client';

import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { parseAgentApplied } from '@/components/console/agent/agent-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface AgentBadgeProps {
  /** `RequestLogPublic.agentApplied` (`r1o2g3m1`); absent when the request carried nothing. */
  applied: string | null | undefined;
}

/**
 * The marker of an augmented request in the log: which of review, guidance, genes and memories the
 * router added. A row without the column renders nothing, so the table is unchanged for it.
 */
export function AgentBadge({ applied }: AgentBadgeProps): ReactNode {
  const { t } = useI18n();
  if (typeof applied !== 'string' || applied.length === 0) return null;
  const counts = parseAgentApplied(applied);
  const parts = counts
    ? [
        counts.reflection > 0 ? t('agent.log.partReflection', { count: counts.reflection }) : null,
        counts.guidance > 0 ? t('agent.log.partGuidance', { count: counts.guidance }) : null,
        counts.gene > 0 ? t('agent.log.partGene', { count: counts.gene }) : null,
        counts.memory > 0 ? t('agent.log.partMemory', { count: counts.memory }) : null,
      ].filter((part): part is string => part !== null)
    : [];
  const summary = parts.length > 0 ? parts.join(' \u00B7 ') : t('agent.log.partUnknown');
  return (
    <Badge tone="brand" title={t('agent.log.badgeTitle', { summary })} data-agent-applied={applied}>
      <Sparkles size={12} aria-hidden="true" className="mr-1" />
      {t('agent.log.badge')}
    </Badge>
  );
}
