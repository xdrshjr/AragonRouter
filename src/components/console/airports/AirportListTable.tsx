'use client';

import type { ReactNode } from 'react';
import { Pencil, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Switch } from '@/components/ui/Switch';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableMessage, TableRow,
} from '@/components/ui/Table';
import type { AirportPublic } from '@/components/console/types';
import {
  AIRPORTS_EMPTY_ACTION, AIRPORTS_EMPTY_DESCRIPTION, AIRPORTS_EMPTY_TITLE,
  describeAirportHealthDetail, describeAirportSummary, describeAirportSync, describeAutoSync,
  describeExpiry, describeTestAll, describeTraffic, describeNodeCount, needsCore,
} from '@/components/console/airports/airport-copy';

export interface AirportListTableProps {
  airports: readonly AirportPublic[];
  /** Airports whose row is being written right now (switch, sync, delete). */
  pendingIds: ReadonlySet<string>;
  /** Confirmed switch writes the fetched row may not show yet. */
  enabledOverrides: Readonly<Record<string, boolean>>;
  /** The airport whose sync report is being computed, if any. */
  syncingId: string | null;
  /** False when the core engine is off; a pool that needs it then says so per row. */
  coreEnabled: boolean;
  busy: boolean;
  onToggleEnabled: (airport: AirportPublic, enabled: boolean) => void;
  onEdit: (airport: AirportPublic) => void;
  onSync: (airport: AirportPublic) => void;
  onTestAll: (airport: AirportPublic) => void;
  onDelete: (airport: AirportPublic) => void;
  onAddAirport: () => void;
}

interface AirportRowProps extends Omit<AirportListTableProps, 'airports' | 'onAddAirport'> {
  airport: AirportPublic;
}

/** Name and redacted subscription hint: the two things that identify an airport. */
function AirportIdentityCells({ airport }: { airport: AirportPublic }): ReactNode {
  return (
    <>
      <TableCell className="max-w-[16rem]">
        <span className="block truncate font-medium text-text" title={airport.name}>
          {airport.name}
        </span>
        {airport.subscriptionUrlHint.length > 0 ? (
          <span
            className="mono block truncate text-[11px] text-muted"
            title={airport.subscriptionUrlHint}
          >
            {airport.subscriptionUrlHint}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <span className="block text-xs text-text">{describeAirportSummary(airport)}</span>
        <span className="mt-0.5 block text-[11px] leading-4 text-muted">
          {describeNodeCount(airport)}
        </span>
      </TableCell>
    </>
  );
}

/** One airport. Split out so the body stays a mapping rather than a 60-line cell tree. */
function AirportRow(props: AirportRowProps): ReactNode {
  const { airport, pendingIds, enabledOverrides, syncingId, coreEnabled, busy } = props;
  const enabled = enabledOverrides[airport.id] ?? airport.enabled;
  const sync = describeAirportSync(airport);
  const detail = describeAirportHealthDetail(airport);
  const traffic = describeTraffic(airport.traffic);
  const expiry = describeExpiry(airport.expiresAt);
  return (
    <TableRow hover>
      <AirportIdentityCells airport={airport} />
      <TableCell>
        <Badge tone={sync.tone} dot={sync.tone !== 'neutral'} title={sync.title}>
          {sync.text}
        </Badge>
        {traffic !== null || expiry !== null ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-muted">
            {[traffic, expiry].filter((part): part is string => part !== null).join(' · ')}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <span className="text-xs text-muted">{describeAutoSync(airport)}</span>
      </TableCell>
      <TableCell align="center">
        <div className="flex flex-col items-center gap-1">
          <Switch
            size="sm"
            checked={enabled}
            pending={pendingIds.has(airport.id)}
            label={`${enabled ? 'Disable' : 'Enable'} ${airport.name}`}
            onCheckedChange={(next) => {
              props.onToggleEnabled(airport, next);
            }}
          />
          {!coreEnabled && needsCore(airport.summary) ? (
            <span className="text-[11px] leading-4 text-warning" title="Every node needs the core">
              core required
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell align="right">
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            loading={syncingId === airport.id}
            loadingLabel="Previewing"
            onClick={() => {
              props.onSync(airport);
            }}
            leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          >
            Sync
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || airport.summary.nodes === 0}
            title="Test every node of this airport through the gateway"
            onClick={() => {
              props.onTestAll(airport);
            }}
            leftIcon={<Zap size={13} aria-hidden="true" />}
          >
            {describeTestAll(airport.summary.nodes)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              props.onEdit(airport);
            }}
            leftIcon={<Pencil size={13} aria-hidden="true" />}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${airport.name}`}
            disabled={busy}
            onClick={() => {
              props.onDelete(airport);
            }}
            leftIcon={<Trash2 size={13} aria-hidden="true" />}
          >
            Delete
          </Button>
        </div>
        {detail !== null ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-muted">{detail}</span>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

/**
 * The airport table.
 *
 * Pure presentation - the copy comes from `airport-copy.ts` and the panel owns every write,
 * including the optimistic overlay and its rollback. A pool whose every node needs the core
 * says so in its own row instead of hiding behind a global banner, because it is a property
 * of that subscription, not of the page.
 */
export function AirportListTable(props: AirportListTableProps): ReactNode {
  const { airports } = props;
  return (
    <Table minWidth={1040} caption="Airport subscriptions">
      <TableHeader>
        <TableRow>
          <TableHead>Airport</TableHead>
          <TableHead>Nodes</TableHead>
          <TableHead>Last sync</TableHead>
          <TableHead>Auto-sync</TableHead>
          <TableHead align="center">Enabled</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {airports.length === 0 ? (
          <TableMessage colSpan={6}>
            <EmptyState
              compact
              title={AIRPORTS_EMPTY_TITLE}
              description={AIRPORTS_EMPTY_DESCRIPTION}
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={props.onAddAirport}
                  leftIcon={<Plus size={13} aria-hidden="true" />}
                >
                  {AIRPORTS_EMPTY_ACTION}
                </Button>
              }
            />
          </TableMessage>
        ) : (
          airports.map((airport) => (
            <AirportRow
              key={airport.id}
              airport={airport}
              pendingIds={props.pendingIds}
              enabledOverrides={props.enabledOverrides}
              syncingId={props.syncingId}
              coreEnabled={props.coreEnabled}
              busy={props.busy}
              onToggleEnabled={props.onToggleEnabled}
              onEdit={props.onEdit}
              onSync={props.onSync}
              onTestAll={props.onTestAll}
              onDelete={props.onDelete}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}
