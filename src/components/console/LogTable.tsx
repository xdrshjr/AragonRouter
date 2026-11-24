'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableMessage, TableRow } from '@/components/ui/Table';
import { formatDateTimeShort, formatLatency, formatTokens, statusTone, truncateEnd } from '@/components/console/format';
import { describeLogCredential } from '@/components/console/credential-view';
import { describeLogEgress, hasEgressFields } from '@/components/console/airports/airport-copy';
import { AgentBadge } from '@/components/console/agent/AgentBadge';
import { CapabilityBadge } from '@/components/console/media/CapabilityBadge';
import type { RequestLogPublic } from '@/components/console/types';

export interface LogTableProps {
  rows: readonly RequestLogPublic[];
  /** `compact` hides the path/upstream columns for the overview card. */
  variant?: 'full' | 'compact';
  /** Message rendered when `rows` is empty. */
  emptyMessage?: string;
  /** Optional trailing column (logs page uses it for row details). */
  renderActions?: (row: RequestLogPublic) => ReactNode;
  /** Highlight rows that failed. */
  emphasisErrors?: boolean;
  /**
   * C-EGRESS: force the Egress column on or off. Left `undefined` it appears exactly when a
   * row carries the four optional egress fields - the member view never does, so the column
   * stays out of it without the panel having to say so.
   */
  showEgress?: boolean;
}

/**
 * Request log table shared by the overview card and the logs page (C8 rows).
 *
 * A failed row shows its `error` as the cell tooltip and gets a danger-tinted
 * status badge, so an operator can scan for problems without opening anything.
 *
 * The Egress column is additive (C-EGRESS): the four fields are optional on the row, so a
 * server that predates the pool, a member's own log and the compact overview render exactly
 * as they did before the column existed.
 */
export function LogTable({
  rows,
  variant = 'full',
  emptyMessage = 'No requests match the current filters.',
  renderActions,
  emphasisErrors = true,
  showEgress,
}: LogTableProps): ReactNode {
  const compact = variant === 'compact';
  const egressColumn = showEgress ?? rows.some(hasEgressFields);
  const columnCount = (compact ? 6 : 8) + (egressColumn ? 1 : 0) + (renderActions ? 1 : 0);

  return (
    <Table minWidth={compact ? 640 : 960} caption="Request log">
      <TableHeader>
        <TableRow>
          <TableHead>Time</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Model</TableHead>
          {compact ? null : <TableHead>Path</TableHead>}
          {compact ? null : <TableHead>Protocol</TableHead>}
          <TableHead align="right">Latency</TableHead>
          <TableHead align="right">Tokens</TableHead>
          <TableHead>Key</TableHead>
          {egressColumn ? <TableHead>Egress</TableHead> : null}
          {renderActions ? <TableHead align="right">Details</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={columnCount}>{emptyMessage}</TableMessage>
        ) : (
          rows.map((row) => {
            const failed = row.status >= 400 || row.error !== null;
            const egress = describeLogEgress(row);
            return (
              <TableRow key={row.id} hover>
                <TableCell className="whitespace-nowrap text-muted" title={row.createdAt}>
                  {formatDateTimeShort(row.createdAt)}
                </TableCell>
                <TableCell>
                  <Badge
                    tone={statusTone(row.status)}
                    mono
                    className={emphasisErrors && failed ? 'font-semibold' : undefined}
                    title={row.error ?? undefined}
                  >
                    {row.status}
                  </Badge>
                  {row.stream ? (
                    <Badge tone="info" className="ml-1" title="Server-sent events were streamed">
                      SSE
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.capability ? (
                    <span className="mr-1.5 inline-block align-middle">
                      <CapabilityBadge capability={row.capability} />
                    </span>
                  ) : null}
                  <span className="mono text-xs text-text" title={row.model ?? undefined}>
                    {row.model ? truncateEnd(row.model, 32) : '—'}
                  </span>
                  {row.agentApplied ? (
                    <span className="ml-1.5 inline-block align-middle">
                      <AgentBadge applied={row.agentApplied} />
                    </span>
                  ) : null}
                </TableCell>
                {compact ? null : (
                  <TableCell className="whitespace-nowrap">
                    <span className="mono text-xs text-muted" title={row.upstream ? `${row.path} to ${row.upstream}` : row.path}>
                      {truncateEnd(row.path, 40)}
                    </span>
                  </TableCell>
                )}
                {compact ? null : (
                  <TableCell>
                    <span className="text-xs text-muted">{row.protocol}</span>
                  </TableCell>
                )}
                <TableCell align="right" numeric className="whitespace-nowrap text-muted">
                  {formatLatency(row.latencyMs)}
                </TableCell>
                <TableCell align="right" numeric className="whitespace-nowrap text-muted">
                  <span title={`input ${row.inputTokens ?? 0} / output ${row.outputTokens ?? 0}`}>
                    {formatTokens(row.inputTokens)} / {formatTokens(row.outputTokens)}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <span className="mono text-[11px] text-muted" title={row.apiKeyId ?? undefined}>
                    {row.apiKeyId ? truncateEnd(row.apiKeyId, 12) : '—'}
                  </span>
                </TableCell>
                {egressColumn ? (
                  <TableCell className="max-w-[12rem] whitespace-nowrap">
                    <span className="block truncate text-xs text-text" title={egress.title}>
                      {egress.label}
                    </span>
                  </TableCell>
                ) : null}
                {renderActions ? <TableCell align="right">{renderActions(row)}</TableCell> : null}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

/** Which pool key served the request, as one detail value. */
function CredentialValue({ row }: { row: RequestLogPublic }): ReactNode {
  const credential = describeLogCredential(row);
  if (credential.kind === 'none') return credential.label;
  if (credential.kind === 'named') return credential.label;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="neutral">{credential.label}</Badge>
      <span className="mono text-[11px] text-muted">{credential.shortId}</span>
    </span>
  );
}

type DetailEntry = readonly [string, ReactNode];

/** The capability row of a media call; a relay row has none. */
function capabilityEntries(row: RequestLogPublic): DetailEntry[] {
  if (!row.capability) return [];
  return [['Capability', <CapabilityBadge key="capability" capability={row.capability} />]];
}

/**
 * The failure sentence of an administrator's row, when the server recorded one.
 *
 * `error` is an enumerable code; the address and the syscall live in `errorDetail`. Rendered
 * only when the field is present, because a member's row never carries it - the gate is the
 * server's, not this function's.
 */
function diagnosticEntries(row: RequestLogPublic): DetailEntry[] {
  if (!row.errorDetail) return [];
  return [
    ['Error detail', <span key="error-detail" className="mono text-xs">{row.errorDetail}</span>],
  ];
}

/** The two extra rows of the administrator view. */
function credentialEntries(row: RequestLogPublic): DetailEntry[] {
  const attempts = row.credentialAttempts;
  return [
    ['Upstream key', <CredentialValue key="credential" row={row} />],
    ['Keys tried', typeof attempts === 'number' ? String(attempts) : '—'],
  ];
}

/**
 * C-EGRESS: the four egress rows of the administrator view.
 *
 * Rendered only when the row carries the fields at all (`hasEgressFields`), because a
 * member's log never does - and printing "Direct" for a field the server never sent would be
 * an invention, not a fact.
 */
function egressEntries(row: RequestLogPublic): DetailEntry[] {
  if (!hasEgressFields(row)) return [];
  const egress = describeLogEgress(row);
  return [
    [
      'Egress node',
      <span key="egress-node" className="flex flex-wrap items-center gap-1.5">
        <span className="text-text">{egress.label}</span>
        {row.egressNodeId === null || row.egressNodeId === undefined ? null : (
          <span className="mono text-[11px] text-muted">{row.egressNodeId}</span>
        )}
      </span>,
    ],
    ['Egress airport', row.egressAirportId ?? '—'],
    ['Egress attempts', egress.attempts ?? '—'],
  ];
}

export interface LogDetailListProps {
  row: RequestLogPublic;
  /**
   * Administrator view only: adds the pool key that served the request and how many keys
   * were tried. A member's log never carries these fields, so their panel leaves it off.
   */
  showCredential?: boolean;
  /**
   * C-EGRESS: adds the egress node, its airport and the node attempts. Left `undefined` the
   * rows appear exactly when the row carries the optional egress fields.
   */
  showEgress?: boolean;
}

/** Detail block shown inside the log details dialog. */
export function LogDetailList({
  row,
  showCredential = false,
  showEgress,
}: LogDetailListProps): ReactNode {
  const egressRows = (showEgress ?? true) ? egressEntries(row) : [];
  const entries: readonly DetailEntry[] = [
    ['Request id', <span key="id" className="mono text-xs">{row.id}</span>],
    ['Received', formatDateTimeShort(row.createdAt)],
    ['Protocol', row.protocol],
    ['Path', <span key="path" className="mono text-xs">{row.path}</span>],
    ['Upstream', row.upstream ? <span key="up" className="mono text-xs">{row.upstream}</span> : '—'],
    ['Model', row.model ?? '—'],
    ...capabilityEntries(row),
    ['Status', <Badge key="status" tone={statusTone(row.status)} mono>{row.status}</Badge>],
    ['Latency', formatLatency(row.latencyMs)],
    ['Input tokens', row.inputTokens === null ? '—' : String(row.inputTokens)],
    ['Output tokens', row.outputTokens === null ? '—' : String(row.outputTokens)],
    ['Streamed', row.stream ? 'Yes (SSE)' : 'No'],
    ['API key', row.apiKeyId ?? '—'],
    ...(showCredential ? credentialEntries(row) : []),
    ...egressRows,
    ['Error', row.error ?? '—'],
    ...diagnosticEntries(row),
  ];

  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 text-xs">
      {entries.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="label-caps">{label}</dt>
          <dd className="break-words text-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
