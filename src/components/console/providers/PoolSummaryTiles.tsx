'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { formatNumber } from '@/components/console/format';
import type { CredentialStatusFilter, CredentialSummary } from '@/components/console/types';

type TileTone = 'neutral' | 'brand' | 'warning' | 'danger';

export interface PoolTile {
  key: 'total' | 'available' | 'cooling' | 'attention' | 'disabled';
  label: string;
  value: number;
  tone: TileTone;
  /** Filter applied when the tile is activated. */
  filter: CredentialStatusFilter;
  hint: string;
}

const VALUE_TONES: Record<TileTone, string> = {
  neutral: 'text-text',
  brand: 'text-brand',
  warning: 'text-warning',
  danger: 'text-danger',
};

/** The five counters, each tied to the list filter that shows the keys it counts. */
export function buildPoolTiles(summary: CredentialSummary): PoolTile[] {
  return [
    {
      key: 'total',
      label: 'Total',
      value: summary.total,
      tone: 'neutral',
      filter: 'all',
      hint: 'Every key in the pool',
    },
    {
      key: 'available',
      label: 'Available',
      value: summary.available,
      tone: 'brand',
      filter: 'healthy',
      hint: 'Enabled and ready to serve',
    },
    {
      key: 'cooling',
      label: 'Cooling down',
      value: summary.cooling,
      tone: 'warning',
      filter: 'cooling',
      hint: 'Tried last until the pause ends',
    },
    {
      key: 'attention',
      label: 'Needs attention',
      value: summary.attention,
      tone: 'danger',
      filter: 'attention',
      hint: 'Enabled but invalid or out of quota',
    },
    {
      key: 'disabled',
      label: 'Disabled',
      value: summary.disabled,
      tone: 'neutral',
      filter: 'disabled',
      hint: 'Switched off, never used',
    },
  ];
}

export interface PoolSummaryTilesProps {
  summary: CredentialSummary;
  activeFilter: CredentialStatusFilter;
  onSelectFilter: (filter: CredentialStatusFilter) => void;
  loading?: boolean;
}

/**
 * Five clickable counters; pressing one sets the list filter that shows the keys it counts
 * (`aria-pressed` marks the active one).
 */
export function PoolSummaryTiles({
  summary,
  activeFilter,
  onSelectFilter,
  loading = false,
}: PoolSummaryTilesProps): ReactNode {
  return (
    <ul
      aria-label="Pool summary"
      aria-busy={loading || undefined}
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
    >
      {buildPoolTiles(summary).map((tile) => {
        const pressed = tile.filter === activeFilter;
        return (
          <li key={tile.key}>
            <button
              type="button"
              aria-pressed={pressed}
              title={tile.hint}
              onClick={() => {
                onSelectFilter(tile.filter);
              }}
              className={cn(
                'flex h-full w-full flex-col gap-1 rounded-card border bg-surface p-3',
                'text-left shadow-card',
                'transition-colors duration-150 ease-console hover:border-border-strong',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                'focus-visible:outline-brand',
                pressed ? 'border-brand/60' : 'border-border',
              )}
            >
              <span className="label-caps">{tile.label}</span>
              <span
                className={cn(
                  'tabular text-2xl font-semibold leading-8 tracking-tight',
                  loading ? 'text-muted' : VALUE_TONES[tile.tone],
                )}
              >
                {formatNumber(tile.value)}
              </span>
              <span className="text-[11px] leading-4 text-muted">{tile.hint}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
