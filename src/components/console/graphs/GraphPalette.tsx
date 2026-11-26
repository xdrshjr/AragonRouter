'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { kindHintKey, kindKey, PALETTE_KINDS } from '@/components/console/graphs/graph-copy';
import { kindTone } from '@/components/console/graphs/graph-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphNodeKindView } from '@/components/console/graphs/graph-types';

export interface GraphPaletteProps {
  onAdd: (kind: GraphNodeKindView) => void;
  /** The entry kind is disabled once a graph already has one: two entries are always invalid. */
  hasEntry: boolean;
}

/**
 * The seven node kinds (spec GW item 69, §7.2-1).
 *
 * Each row carries one sentence of plain language. Without it a member has to guess what the
 * difference between "branch" and "step" is, and guessing produces graphs that validate but do
 * not mean anything.
 */
export function GraphPalette({ onAdd, hasEntry }: GraphPaletteProps): ReactNode {
  const { t } = useI18n();
  return (
    <nav aria-label={t('graph.action.addNode')} className="flex w-56 shrink-0 flex-col gap-1.5">
      {PALETTE_KINDS.map((kind) => {
        const disabled = kind === 'entry' && hasEntry;
        return (
          <button
            key={kind}
            type="button"
            disabled={disabled}
            onClick={() => onAdd(kind)}
            className={cn(
              'flex flex-col gap-0.5 rounded-md border border-border-strong bg-surface px-2.5 py-2 text-left',
              'transition-colors duration-150 motion-reduce:transition-none',
              'hover:border-text-muted hover:bg-surface-2',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
              disabled ? 'cursor-not-allowed opacity-40 hover:border-border-strong hover:bg-surface' : '',
            )}
          >
            <span className="flex items-center gap-1.5">
              <span className={cn('rounded border px-1.5 py-px text-[10px] uppercase', kindTone(kind))}>
                {t(kindKey(kind))}
              </span>
            </span>
            <span className="text-[11px] leading-snug text-muted">{t(kindHintKey(kind))}</span>
          </button>
        );
      })}
    </nav>
  );
}
