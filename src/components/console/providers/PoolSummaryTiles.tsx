'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { formatNumber } from '@/components/console/format';
import { formatFailoverRate } from '@/components/console/credential-view';
import { Sparkline } from '@/components/console/providers/Sparkline';
import type {
  CredentialStatusFilter,
  CredentialSummary,
  CredentialUsage,
  PoolHealth,
} from '@/components/console/types';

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
      hint: 'Enabled and not cooling down',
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
  /** Operator counters (usable / expiring); adds the second row when given. */
  pool?: PoolHealth;
  /** Pool usage of the last 24 h; adds the failover tile when given. */
  usage?: CredentialUsage | null;
}

interface InsightProps {
  pool: PoolHealth;
  usage: CredentialUsage | null;
  activeFilter: CredentialStatusFilter;
  onSelectFilter: (filter: CredentialStatusFilter) => void;
}

const INSIDE_CARD =
  'flex h-full w-full flex-col gap-1 rounded-card border bg-surface p-3 text-left shadow-card';

/**
 * Second row: what the first row cannot say. `Usable` is stricter than `Available` (it
 * also drops invalid, out-of-quota and expired keys), so the two are labelled to be told
 * apart; `Expiring soon` opens that filter; `Failover rate` is the share of the last 24 h
 * of requests that needed a second key, with the request volume as a line.
 */
export function PoolInsightTiles({
  pool,
  usage,
  activeFilter,
  onSelectFilter,
}: InsightProps): ReactNode {
  const expiring = pool.expiring + pool.expired;
  return (
    <ul aria-label="Pool health" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <li>
        <div className={cn(INSIDE_CARD, 'border-border')}>
          <span className="label-caps">Usable now</span>
          <span className="tabular text-2xl font-semibold leading-8 tracking-tight text-text">
            {formatNumber(pool.usable)}
            <span className="ml-1 text-sm font-normal text-muted">
              of {formatNumber(pool.enabled)}
            </span>
          </span>
          <span className="text-[11px] leading-4 text-muted">
            Enabled, not cooling, not invalid, not expired
          </span>
        </div>
      </li>
      <li>
        <button
          type="button"
          aria-pressed={activeFilter === 'expiring'}
          onClick={() => {
            onSelectFilter('expiring');
          }}
          className={cn(
            INSIDE_CARD,
            'transition-colors duration-150 ease-console hover:border-border-strong',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
            'focus-visible:outline-brand',
            activeFilter === 'expiring' ? 'border-brand/60' : 'border-border',
          )}
        >
          <span className="label-caps">Expiring soon</span>
          <span
            className={cn(
              'tabular text-2xl font-semibold leading-8 tracking-tight',
              expiring > 0 ? 'text-warning' : 'text-text',
            )}
          >
            {formatNumber(pool.expiring)}
          </span>
          <span className="text-[11px] leading-4 text-muted">
            {pool.expired > 0 ? `${pool.expired} already expired · ` : ''}Within 7 days
          </span>
        </button>
      </li>
      <li>
        <div className={cn(INSIDE_CARD, 'border-border')}>
          <span className="label-caps">Failover rate · 24 h</span>
          <span className="tabular text-2xl font-semibold leading-8 tracking-tight text-text">
            {usage ? formatFailoverRate(usage.pool.failoverRate) : '—'}
          </span>
          <span className="flex items-center gap-2 text-[11px] leading-4 text-muted">
            {usage && usage.pool.buckets.length > 0 ? (
              <Sparkline buckets={usage.pool.buckets} width={72} height={16} />
            ) : null}
            {usage
              ? `${formatNumber(usage.pool.requests)} requests`
              : 'Requests that needed a second key'}
          </span>
        </div>
      </li>
    </ul>
  );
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
  pool,
  usage = null,
}: PoolSummaryTilesProps): ReactNode {
  return (
    <div className="space-y-3">
      <SummaryRow
        summary={summary}
        activeFilter={activeFilter}
        onSelectFilter={onSelectFilter}
        loading={loading}
      />
      {pool ? (
        <PoolInsightTiles
          pool={pool}
          usage={usage}
          activeFilter={activeFilter}
          onSelectFilter={onSelectFilter}
        />
      ) : null}
    </div>
  );
}

function SummaryRow({
  summary,
  activeFilter,
  onSelectFilter,
  loading,
}: Pick<PoolSummaryTilesProps, 'summary' | 'activeFilter' | 'onSelectFilter'> & {
  loading: boolean;
}): ReactNode {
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
