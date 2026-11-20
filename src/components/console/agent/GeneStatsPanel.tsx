'use client';

import type { ReactNode } from 'react';
import type { Gene } from '@/components/console/agent/agent-types';
import { isoOf } from '@/components/console/agent/agent-view';
import { formatDateTimeShort, formatNumber } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface StatEntry {
  key: MessageKey;
  value: number;
}

/** Usage and feedback counters of one gene, plus the probation notice of an auto-saved one. */
export function GeneStatsPanel({ gene }: { gene: Gene }): ReactNode {
  const { t } = useI18n();
  const entries: StatEntry[] = [
    { key: 'agent.gene.statServed', value: gene.stats.served },
    { key: 'agent.gene.statHelped', value: gene.stats.helped },
    { key: 'agent.gene.statMisleading', value: gene.stats.misleading },
    { key: 'agent.gene.statReinforced', value: gene.stats.reinforced },
  ];
  const probation = isoOf(gene.probationUntil);
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3">
        {entries.map((entry) => (
          <div key={entry.key} className="rounded-md border border-border bg-surface-2 p-3">
            <dt className="label-caps">{t(entry.key)}</dt>
            <dd className="tabular mt-1 text-xl font-semibold text-text">{formatNumber(entry.value)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">
        {t('agent.gene.statLastServed')}:{' '}
        {gene.stats.lastServedAt === null
          ? t('common.state.never')
          : formatDateTimeShort(isoOf(gene.stats.lastServedAt))}
      </p>
      {probation && gene.status === 'published' ? (
        <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] p-3 text-xs leading-5 text-text">
          {t('agent.gene.probation', { date: formatDateTimeShort(probation) })}
        </p>
      ) : null}
    </div>
  );
}
