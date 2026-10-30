'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { getCredentialUsage } from '@/components/console/api';
import { USAGE_NOTE, USAGE_WINDOW_LABELS } from '@/components/console/credential-copy';
import { formatFailoverRate } from '@/components/console/credential-view';
import { formatLatency, formatNumber, formatTokens } from '@/components/console/format';
import { Sparkline } from '@/components/console/providers/Sparkline';
import {
  USAGE_WINDOWS,
  type CredentialUsage,
  type CredentialUsageRow,
  type UsageWindow,
} from '@/components/console/types';

const WINDOW_ITEMS = USAGE_WINDOWS.map((value) => ({
  value,
  label: value,
}));

function Stat({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
      <dt className="label-caps">{label}</dt>
      <dd className="tabular mt-0.5 text-lg font-semibold leading-6 text-text">{value}</dd>
    </div>
  );
}

/** Figures for one key; a key that served nothing in the window reads as all zeros. */
interface KeyFiguresProps {
  row: CredentialUsageRow | undefined;
  usage: CredentialUsage;
}

function KeyFigures({ row, usage }: KeyFiguresProps): ReactNode {
  const figures = row ?? {
    credentialId: '',
    requests: 0,
    failures: 0,
    failovers: 0,
    avgLatencyMs: null,
    inputTokens: 0,
    outputTokens: 0,
  };
  const series = usage.buckets ?? [];
  return (
    <>
      <dl className="grid grid-cols-2 gap-2">
        <Stat label="Requests served" value={formatNumber(figures.requests)} />
        <Stat label="Failed" value={formatNumber(figures.failures)} />
        <Stat label="Needed a second key" value={formatNumber(figures.failovers)} />
        <Stat
          label="Average latency"
          value={figures.avgLatencyMs === null ? '—' : formatLatency(figures.avgLatencyMs)}
        />
        <Stat label="Input tokens" value={formatTokens(figures.inputTokens)} />
        <Stat label="Output tokens" value={formatTokens(figures.outputTokens)} />
      </dl>
      {series.length > 0 ? (
        <div className="mt-3 flex items-center gap-3 rounded-md border border-border px-3 py-2">
          <Sparkline buckets={series} width={160} height={36} />
          <p className="text-xs leading-5 text-muted">
            Requests per interval (solid) and failures (dashed). Peak{' '}
            <span className="tabular text-text">
              {formatNumber(Math.max(0, ...series.map((bucket) => bucket.requests)))}
            </span>
            .
          </p>
        </div>
      ) : null}
    </>
  );
}

export interface CredentialUsagePanelProps {
  providerId: string;
  credentialId: string;
}

/** The Usage tab: how much work this key did, taken from the request log. */
export function CredentialUsagePanel({
  providerId,
  credentialId,
}: CredentialUsagePanelProps): ReactNode {
  const [window, setWindow] = useState<UsageWindow>('24h');
  const [fresh, setFresh] = useState(false);
  const loader = useCallback(
    (signal: AbortSignal) =>
      getCredentialUsage(providerId, { window, credentialId, fresh }, signal),
    [providerId, window, credentialId, fresh],
  );
  const usage = useAdminQuery(loader, [providerId, window, credentialId, fresh]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          items={WINDOW_ITEMS}
          value={window}
          onChange={(next) => {
            setFresh(false);
            setWindow(next);
          }}
          label="Usage window"
        />
        <Button
          size="sm"
          variant="ghost"
          loading={usage.fetching}
          loadingLabel="Refreshing"
          leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          onClick={() => {
            if (fresh) usage.refresh();
            else setFresh(true);
          }}
        >
          Refresh
        </Button>
      </div>
      <p className="text-xs text-muted">{USAGE_WINDOW_LABELS[window]}</p>
      {usage.error ? (
        <ErrorState
          compact
          title="Usage is unavailable"
          message={usage.error.message}
          action={
            <Button size="sm" variant="secondary" onClick={usage.refresh}>
              Try again
            </Button>
          }
        />
      ) : usage.loading || !usage.data ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted" role="status">
          <Spinner size={14} label={null} /> Loading usage
        </div>
      ) : (
        <>
          <KeyFigures
            row={usage.data.perCredential.find((row) => row.credentialId === credentialId)}
            usage={usage.data}
          />
          <p className="text-xs leading-5 text-muted">
            Whole pool: {formatNumber(usage.data.pool.requests)} requests,{' '}
            {formatFailoverRate(usage.data.pool.failoverRate)} needed a second key.
          </p>
        </>
      )}
      <p className="text-xs leading-5 text-muted">{USAGE_NOTE}</p>
    </div>
  );
}
