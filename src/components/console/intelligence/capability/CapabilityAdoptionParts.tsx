'use client';

import type { ReactNode } from 'react';
import {
  COUNTER_IDS,
  COUNTER_KEYS,
} from '@/components/console/intelligence/capability/capability-copy';
import type {
  CapabilitySnapshot,
} from '@/components/console/intelligence/capability/capability-types';
import { shareOf } from '@/components/console/intelligence/capability/capability-view';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface BarProps {
  value: number;
  max: number;
  label: string;
  /** Spoken value; the number also sits in the surrounding copy. */
  valueText: string;
  tone: 'brand' | 'muted';
}

/** A thin horizontal bar (`role="progressbar"`); the fill width is the only thing that moves. */
export function Bar({ value, max, label, valueText, tone }: BarProps): ReactNode {
  const width = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(Math.max(value, 0), max)}
      aria-valuetext={valueText}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <div
        className={cn('h-full rounded-full', tone === 'brand' ? 'bg-brand' : 'bg-border-strong')}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

export interface DistributionListProps {
  title: string;
  counts: Readonly<Record<string, number>>;
  labelOf: (id: string) => string;
  /** Under each row: an explanation of the class, when there is one. */
  hintOf?: (id: string) => string;
}

/** Count and share of each class in the window, one bar per row. */
export function DistributionList(props: DistributionListProps): ReactNode {
  const { title, counts, labelOf, hintOf } = props;
  const { t } = useI18n();
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-xs font-medium text-text">{title}</h3>
      <ul className="space-y-2.5">
        {Object.entries(counts).map(([id, count]) => (
          <li key={id} data-distribution={id} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 break-words text-text">{labelOf(id)}</span>
              <span className="tabular shrink-0 text-muted">
                {t('intelligence.capability.countShare', { count, share: shareOf(count, total) })}
              </span>
            </div>
            <Bar
              value={count}
              max={Math.max(1, total)}
              label={labelOf(id)}
              valueText={t('intelligence.capability.countShare', {
                count,
                share: shareOf(count, total),
              })}
              tone="muted"
            />
            {hintOf ? <p className="text-[11px] leading-4 text-muted">{hintOf(id)}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Tool names the executor table could not classify: candidates for extending it. */
export function UnclassifiedTools({
  tools,
}: {
  tools: CapabilitySnapshot['executors']['unclassified'];
}): ReactNode {
  const { t } = useI18n();
  return (
    <section aria-label={t('intelligence.capability.unclassifiedTitle')} className="space-y-2">
      <h3 className="text-xs font-medium text-text">
        {t('intelligence.capability.unclassifiedTitle')}
      </h3>
      <p className="text-xs leading-5 text-muted">
        {t('intelligence.capability.unclassifiedHint')}
      </p>
      {tools.length === 0 ? (
        <p className="text-xs text-muted">{t('intelligence.capability.unclassifiedNone')}</p>
      ) : (
        <div className="overflow-hidden rounded-md border border-border">
          <Table caption={t('intelligence.capability.unclassifiedTitle')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('intelligence.capability.unclassifiedName')}</TableHead>
                <TableHead align="right">
                  {t('intelligence.capability.unclassifiedCount')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tools.map((tool) => (
                <TableRow key={tool.name}>
                  <TableCell className="mono break-all text-xs text-text">{tool.name}</TableCell>
                  <TableCell align="right" numeric className="text-xs text-muted">
                    {tool.count}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/** The four process counters, each with a sentence on what it counts. */
export function CounterGrid({ counters }: { counters: CapabilitySnapshot['counters'] }): ReactNode {
  const { t } = useI18n();
  return (
    <section aria-label={t('intelligence.capability.countersTitle')} className="space-y-2">
      <h3 className="text-xs font-medium text-text">
        {t('intelligence.capability.countersTitle')}
      </h3>
      <dl className="grid gap-2 sm:grid-cols-2">
        {COUNTER_IDS.map((id) => {
          const keys: { label: MessageKey; hint: MessageKey } = COUNTER_KEYS[id];
          return (
            <div key={id} data-counter={id} className="rounded-md border border-border px-3 py-2">
              <dt className="flex items-baseline justify-between gap-2 text-xs text-text">
                <span>{t(keys.label)}</span>
                <span className="tabular text-sm font-semibold">{counters[id]}</span>
              </dt>
              <dd className="mt-0.5 text-[11px] leading-4 text-muted">{t(keys.hint)}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
