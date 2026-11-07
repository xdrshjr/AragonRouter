'use client';

import type { ReactNode } from 'react';
import { RefreshCw, RotateCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableMessage, TableRow,
} from '@/components/ui/Table';
import type { EgressStatusPayload } from '@/components/console/types';
import {
  CORE_DISABLED_NOTE, CORE_STOPPED_NOTE, ENGINE_CARD_EYEBROW, ENGINE_CARD_TITLE,
  describeEngineNodeCounts,
} from '@/components/console/airports/airport-copy';

export interface EgressEngineCardProps {
  status: EgressStatusPayload | null;
  loading: boolean;
  error: string | null;
  pending: boolean;
  onRestart: () => void;
  onRefresh: () => void;
}

/** The scalar facts of the core: what runs, which build, since when. */
function CoreFacts({ status }: { status: EgressStatusPayload }): ReactNode {
  const rows: { label: string; value: string }[] = [
    { label: 'Engine', value: status.engine },
    { label: 'Core enabled', value: status.core.enabled ? 'yes' : 'no' },
    { label: 'Running', value: status.core.running ? 'yes' : 'no' },
    { label: 'Version', value: status.core.version ?? '—' },
    { label: 'Binary', value: status.core.binPath ?? '—' },
    { label: 'PID', value: status.core.pid === null ? '—' : String(status.core.pid) },
    { label: 'Started', value: status.core.startedAt ?? '—' },
    { label: 'Restarts', value: String(status.core.restarts) },
    { label: 'Built-in protocols', value: status.builtin.protocols.join(', ') || '—' },
    { label: 'Probe', value: `${status.probe.url} · ${status.probe.timeoutMs} ms` },
  ];
  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="label-caps">{row.label}</dt>
          <dd className="break-words text-text">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The lane table: a real table element from the kit, because a grid of divs is not one. */
function LaneTable({ status }: { status: EgressStatusPayload }): ReactNode {
  return (
    <Table minWidth={360} caption="Core lanes">
      <TableHeader>
        <TableRow>
          <TableHead>Lane</TableHead>
          <TableHead>Port</TableHead>
          <TableHead>Group</TableHead>
          <TableHead>Node</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {status.core.lanes.length === 0 ? (
          <TableMessage colSpan={4}>No lane is bound while the core is not running.</TableMessage>
        ) : (
          status.core.lanes.map((lane) => (
            <TableRow key={lane.index}>
              <TableCell numeric>{lane.index}</TableCell>
              <TableCell numeric>{lane.port}</TableCell>
              <TableCell className="text-xs text-muted">{lane.group}</TableCell>
              <TableCell className="mono text-[11px] text-muted">{lane.nodeId ?? '—'}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

/**
 * The engine card: which dialer runs, whether the optional core is up, and the one action an
 * operator can take about it.
 *
 * `Restart` is disabled - with the reason as its tooltip - when the core is not enabled,
 * because a restart of something that never starts is not a button an operator should press
 * twice before reading the install note.
 */
export function EgressEngineCard(props: EgressEngineCardProps): ReactNode {
  const { status, loading, error, pending, onRestart, onRefresh } = props;
  const restartable = status?.core.enabled === true;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CardTitle
          eyebrow={ENGINE_CARD_EYEBROW}
          description={
            status === null
              ? 'Which dialer carries the upstream calls.'
              : describeEngineNodeCounts(status.nodes)
          }
        >
          {ENGINE_CARD_TITLE}
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {status === null ? null : (
            <Badge
              tone={status.core.running ? 'success' : status.core.enabled ? 'warning' : 'neutral'}
              dot
              title={
                status.core.running
                  ? 'The core answers; nodes that need it are dialable.'
                  : 'The core is not running; nodes that need it are marked unsupported.'
              }
            >
              {status.core.running ? 'running' : status.core.enabled ? 'stopped' : 'disabled'}
            </Badge>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onRefresh}
            loading={loading}
            loadingLabel="Refreshing"
            leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!restartable || pending}
            title={restartable ? 'Restart the core engine' : CORE_DISABLED_NOTE}
            loading={pending}
            loadingLabel="Restarting"
            onClick={onRestart}
            leftIcon={<RotateCw size={13} aria-hidden="true" />}
          >
            Restart
          </Button>
        </div>
      </div>

      <div className="mt-3 space-y-3">
        {loading && status === null ? (
          <LoadingBlock label="Reading the engine status" />
        ) : error !== null ? (
          <ErrorState
            compact
            title="The engine status is unavailable"
            message={error}
            action={
              <Button size="sm" variant="secondary" onClick={onRefresh}>
                Try again
              </Button>
            }
          />
        ) : status === null ? (
          <p className="text-sm text-muted">No engine status yet.</p>
        ) : (
          <>
            <CoreFacts status={status} />
            {!status.core.enabled ? (
              <p className="text-[11px] leading-4 text-muted">{CORE_DISABLED_NOTE}</p>
            ) : status.core.running ? null : (
              <p className="text-[11px] leading-4 text-warning">{CORE_STOPPED_NOTE}</p>
            )}
            {status.core.lastError !== null ? (
              <p role="alert" className="text-xs leading-5 text-danger">
                {status.core.lastError}
              </p>
            ) : null}
            <LaneTable status={status} />
          </>
        )}
      </div>
    </Card>
  );
}
