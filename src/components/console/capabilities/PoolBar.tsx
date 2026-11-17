'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import type { PoolSummaryDto } from '@/components/console/capability-types';
import {
  buildPoolSegments,
  type PoolSegmentId,
} from '@/components/console/capabilities/capability-state';
import { POOL_SEGMENT_KEYS } from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const SEGMENT_FILLS: Readonly<Record<PoolSegmentId, string>> = {
  available: 'bg-brand',
  cooling: 'bg-warning',
  failed: 'bg-danger',
  disabled: 'bg-border-strong',
  expired: 'bg-text-muted',
};

export interface PoolBarProps {
  pool: PoolSummaryDto;
}

/**
 * The pool of an upstream as one coloured bar plus its legend: available, cooling, failed and
 * disabled keys (and expired ones when there are any). The legend repeats every segment as a
 * word and a number, so the bar is never the only carrier of the information.
 */
export function PoolBar({ pool }: PoolBarProps): ReactNode {
  const { t } = useI18n();
  const segments = buildPoolSegments(pool);
  if (segments.length === 0) {
    return <p className="text-xs leading-5 text-muted">{t('capability.pool.empty')}</p>;
  }
  return (
    <div className="space-y-1.5">
      <div
        role="img"
        aria-label={t('capability.pool.aria', { total: pool.total })}
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
      >
        {segments.map((segment) => (
          <span
            key={segment.id}
            className={cn('h-full', SEGMENT_FILLS[segment.id])}
            style={{ width: `${segment.percent}%` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted">
        {segments.map((segment) => (
          <li key={segment.id} className="flex items-center gap-1">
            <span
              aria-hidden="true"
              className={cn('h-1.5 w-1.5 rounded-full', SEGMENT_FILLS[segment.id])}
            />
            {t(POOL_SEGMENT_KEYS[segment.id])}
            <span className="tabular text-text">{segment.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
