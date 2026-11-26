'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { kindTone } from '@/components/console/graphs/graph-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphNodeView } from '@/components/console/graphs/graph-types';
import { kindKey } from '@/components/console/graphs/graph-copy';

export interface GraphNodeCardProps {
  node: GraphNodeView;
  selected: boolean;
  /** The step number shown in the "2 of 5" aria label, and printed on the card. */
  index: number;
  total: number;
  onSelect: (id: string) => void;
}

/**
 * One node on the canvas (spec GW item 66).
 *
 * A card is `role="button"` with a full aria label, because the canvas itself is a picture: a
 * screen reader user must be able to walk the steps in order without touching the SVG. The
 * `doneWhen` summary is shown because that sentence is what makes a node actionable - a title
 * alone says nothing about when the step is over.
 */
export function GraphNodeCard({ node, selected, index, total, onSelect }: GraphNodeCardProps): ReactNode {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="button"
      aria-label={t('graph.canvas.nodeAria', { title: node.title, index, total })}
      aria-pressed={selected}
      onClick={() => onSelect(node.id)}
      className={cn(
        'group absolute flex h-24 w-52 flex-col gap-1 rounded-lg border bg-surface px-3 py-2 text-left',
        'transition-colors duration-150 motion-reduce:transition-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2',
        'focus-visible:ring-offset-surface',
        selected ? 'border-brand shadow-sm' : 'border-border-strong hover:border-text-muted',
      )}
    >
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            'rounded border px-1.5 py-px text-[10px] uppercase tracking-wide',
            kindTone(node.kind),
          )}
        >
          {t(kindKey(node.kind))}
        </span>
        <span className="font-mono text-[10px] text-muted">{node.id}</span>
        <span className="ml-auto font-mono text-[10px] tabular-nums text-muted">
          {index}/{total}
        </span>
      </span>
      <span className="truncate text-sm font-medium text-text">{node.title || '—'}</span>
      <span className="line-clamp-2 text-xs leading-snug text-muted">
        {node.doneWhen.trim().length > 0 ? node.doneWhen : node.purpose}
      </span>
      <span className="mt-auto flex items-center gap-1">
        <Badge tone="neutral" size="sm" mono>
          {node.budgetUnits}
        </Badge>
        {node.maxVisits > 1 ? (
          <Badge tone="neutral" size="sm" mono>
            ×{node.maxVisits}
          </Badge>
        ) : null}
      </span>
    </button>
  );
}
