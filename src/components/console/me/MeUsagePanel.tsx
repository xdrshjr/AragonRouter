'use client';

import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Activity, Gauge, Sparkles, TriangleAlert } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Tabs } from '@/components/ui/Tabs';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useAuth, useOptionalAuth } from '@/components/auth/auth-context';
import { StatCard, StatCardSkeleton } from '@/components/console/StatCard';
import { UsageChart } from '@/components/console/UsageChart';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { getMyUsage, isUnauthorized, type ApiError } from '@/components/console/api';
import {
  formatLatency,
  formatNumber,
  formatPercent,
  formatTokens,
} from '@/components/console/format';
import { STATS_RANGES, type StatsPayload, type StatsRange } from '@/components/console/types';
import { readTier } from '@/components/console/users/user-copy';
import {
  DEFAULT_ME_RANGE,
  ME_SESSION_EXPIRED_TITLE,
  ME_USAGE_EMPTY_DESCRIPTION,
  ME_USAGE_EMPTY_TITLE,
  ME_USAGE_FAILURE_TITLE,
  describeMeFailure,
  meModelTierHint,
  meTierBadge,
} from '@/components/console/me/me-copy';

const RANGE_ITEMS = STATS_RANGES.map((range) => ({ value: range, label: range }));

export interface MeUsageViewProps {
  /** The window the numbers belong to (C-ME-API `range`). */
  range: StatsRange;
  /** `null` while the first page has not arrived. */
  stats: StatsPayload | null;
  /** True only for the very first load, so a refresh keeps the numbers on screen. */
  loading: boolean;
  /** True while any load is in flight (drives the Refresh button). */
  fetching: boolean;
  error: ApiError | null;
  /** The account's plan, shown as a read-only badge next to the numbers. */
  tierLabelText: string;
  tierHint: string;
  tierToneName: BadgeTone;
  onRangeChange: (range: StatsRange) => void;
  onRefresh: () => void;
}

/** The first-load placeholder: four KPI boxes and the chart slot they will fill. */
function MeUsageSkeleton(): ReactNode {
  return (
    <>
      <section
        aria-label="Your key metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCardSkeleton label="Requests" />
        <StatCardSkeleton label="Tokens" />
        <StatCardSkeleton label="Error rate" />
        <StatCardSkeleton label="Avg latency" />
      </section>
      <Card>
        <LoadingBlock label="Loading your usage" />
      </Card>
    </>
  );
}

interface MeUsageLoadedProps {
  stats: StatsPayload;
  range: StatsRange;
}

/**
 * The four KPIs, the usage line and the per-key breakdown of one loaded window.
 *
 * Split out so the state machine in {@link MeUsageView} reads as four branches and so the
 * numbers are only ever rendered from a payload that exists.
 */
function MeUsageLoaded({ stats, range }: MeUsageLoadedProps): ReactNode {
  const totals = stats.totals;
  const tokenTotal = totals.inputTokens + totals.outputTokens;

  return (
    <>
      <section
        aria-label="Your key metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCard
          label="Requests"
          value={formatNumber(totals.requests)}
          hint={`Last ${range}`}
          icon={<Activity size={14} aria-hidden="true" />}
        />
        <StatCard
          label="Tokens"
          value={formatTokens(tokenTotal)}
          title={
            `input ${formatNumber(totals.inputTokens)} / output ` +
            `${formatNumber(totals.outputTokens)}`
          }
          hint={
            `${formatTokens(totals.inputTokens)} in · ` +
            `${formatTokens(totals.outputTokens)} out`
          }
          icon={<Activity size={14} aria-hidden="true" />}
          tone="info"
        />
        <StatCard
          label="Error rate"
          value={formatPercent(totals.errorRate)}
          hint="Share of your requests answering 400 or higher"
          icon={<TriangleAlert size={14} aria-hidden="true" />}
          tone={totals.errorRate > 0.05 ? 'danger' : 'brand'}
        />
        <StatCard
          label="Avg latency"
          value={formatLatency(totals.avgLatencyMs)}
          hint="Upstream round trip, averaged"
          icon={<Gauge size={14} aria-hidden="true" />}
        />
      </section>

      <UsageChart stats={stats} />

      <Card>
        <CardTitle
          eyebrow="Keys"
          description="Per-key counts for the same window, so a runaway client is easy to spot."
        >
          Where the traffic came from
        </CardTitle>
        {stats.byKey.length === 0 ? (
          <p className="mt-3 text-xs leading-5 text-muted">
            No key of this account has served a request in the selected window.
          </p>
        ) : (
          <ul className="mt-3 space-y-1.5 text-xs">
            {stats.byKey.map((row) => (
              <li
                key={row.apiKeyId ?? row.name}
                className={
                  'flex items-center justify-between gap-3 rounded-md border border-border ' +
                  'bg-surface-2 px-3 py-2'
                }
              >
                <span className="truncate text-text" title={row.name}>
                  {row.name}
                </span>
                <span className="tabular shrink-0 text-muted">
                  {formatNumber(row.requests)} requests
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** The "no traffic yet" card; the numbers are all zero, so they are not listed. */
function MeUsageEmpty(): ReactNode {
  return (
    <Card>
      <EmptyState
        icon={<Sparkles size={18} aria-hidden="true" />}
        title={ME_USAGE_EMPTY_TITLE}
        description={ME_USAGE_EMPTY_DESCRIPTION}
        action={
          <Link
            href="/console/my-keys"
            className={
              'inline-flex h-8 items-center rounded-md border border-border-strong ' +
              'bg-surface-2 px-3 text-xs font-medium text-text hover:border-text-muted'
            }
          >
            Manage my keys
          </Link>
        }
      />
    </Card>
  );
}

/**
 * The member overview: the account's own KPI numbers and usage line.
 *
 * Presentational on purpose - every input is a prop, so `tests/ui/member-panels.test.tsx`
 * can render the loading, empty, failure and loaded states without a DOM or a fetch.
 * The four states are the acceptance criterion; the *data* is always the caller's.
 *
 * The state machine is exclusive: a failure shows the failure card and nothing else until
 * data arrives, because a "Loading your usage" skeleton under a "Your usage is
 * unavailable" card is a spinner that can never resolve.
 */
export function MeUsageView({
  range,
  stats,
  loading,
  fetching,
  error,
  tierLabelText,
  tierHint,
  tierToneName,
  onRangeChange,
  onRefresh,
}: MeUsageViewProps): ReactNode {
  const mountedInShell = useOptionalAuth() !== null;

  // A 401 is the shell's business (dialog + guest view): the transport already raised the
  // expiry signal, so the panel stays quiet and does not flash "unavailable" behind the
  // sign-in form. Mounted *without* a shell nothing would react to that signal, and a
  // blank page is the one outcome the member cannot act on, so the failure card below is
  // rendered with the session-expired title instead.
  if (error !== null && isUnauthorized(error) && mountedInShell) return null;

  const sessionExpired = error !== null && isUnauthorized(error);
  const totals = stats?.totals ?? null;
  // A first load that failed keeps the failure card alone; only a clean load may show the
  // placeholder. (A refresh failure keeps the numbers it already has, under the card.)
  const showSkeleton = error === null && (loading || totals === null);

  let body: ReactNode = null;
  if (showSkeleton) {
    body = <MeUsageSkeleton />;
  } else if (stats !== null && totals !== null) {
    body =
      totals.requests === 0 ? (
        <MeUsageEmpty />
      ) : (
        <MeUsageLoaded stats={stats} range={range} />
      );
  }
  // The remaining case - failed with no data - is fully described by the card above.

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-caps">My usage</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Your traffic</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
            Requests made with the keys that belong to this account, for the last {range}. Nobody
            else&apos;s traffic is counted here.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            items={RANGE_ITEMS}
            value={range}
            onChange={onRangeChange}
            label="Usage range"
            size="sm"
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={onRefresh}
            loading={fetching}
            loadingLabel="Refreshing"
          >
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={tierToneName}>{tierLabelText} plan</Badge>
        <span className="text-[11px] leading-4 text-muted">{tierHint}</span>
      </div>

      {error !== null ? (
        <ErrorState
          title={sessionExpired ? ME_SESSION_EXPIRED_TITLE : ME_USAGE_FAILURE_TITLE}
          message={describeMeFailure(error)}
          action={
            <Button size="sm" variant="secondary" onClick={onRefresh}>
              Try again
            </Button>
          }
        />
      ) : null}

      {body}

      <p className="text-[11px] leading-4 text-muted">
        Numbers come from <span className="mono text-text">GET /api/me/usage</span> and count only
        the keys owned by this account. Administrators see instance-wide totals on their own
        dashboard.
      </p>
    </div>
  );
}

/**
 * `/console` for a `member` (C-ME-API `GET /api/me/usage`).
 *
 * The shell mounts this instead of the administrator overview, so a member never
 * issues an `/api/admin/**` request: the only endpoint touched here is the caller's
 * own usage.
 */
export function MeUsagePanel(): ReactNode {
  const auth = useAuth();
  const [range, setRange] = useState<StatsRange>(DEFAULT_ME_RANGE);

  const loader = useCallback((signal: AbortSignal) => getMyUsage(range, signal), [range]);
  const stats = useAdminQuery(loader, [range]);

  useSessionExpiryRedirect(stats.error);

  const tier = readTier(auth.user?.tier ?? null);
  const badge = meTierBadge(tier);

  return (
    <MeUsageView
      range={range}
      stats={stats.data}
      loading={stats.loading}
      fetching={stats.fetching}
      error={stats.error}
      tierLabelText={badge.label}
      tierToneName={badge.tone}
      tierHint={meModelTierHint(tier)}
      onRangeChange={(next) => {
        setRange(next);
      }}
      onRefresh={stats.refresh}
    />
  );
}
