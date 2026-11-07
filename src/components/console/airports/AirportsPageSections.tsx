'use client';

import { type ReactNode } from 'react';
import { Plus, RefreshCw, Waypoints } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import type { AdminQueryState } from '@/components/console/use-admin-query';
import { AirportListTable } from '@/components/console/airports/AirportListTable';
import {
  AIRPORTS_FAILURE_TITLE, AIRPORTS_INTRO, AIRPORT_LIST_DESCRIPTION, AIRPORT_LIST_EYEBROW,
  AIRPORT_LIST_TITLE,
} from '@/components/console/airports/airport-copy';
import type { AirportPublic } from '@/components/console/types';

/**
 * The airport half of `/console/airports`: the page heading and the subscription card.
 *
 * Nothing here reads or writes: every handler and every row arrives as a prop, which is what
 * lets `AirportsPanel` stay a thin orchestration.
 */

/** The heading row of the page. */
export function AirportsHeader(props: {
  count: number;
  fetching: boolean;
  onRefresh: () => void;
  onAdd: () => void;
}): ReactNode {
  return (
    <section className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="label-caps">Airports</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Egress pool</h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">{AIRPORTS_INTRO}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral" mono>
          {`${props.count} airports`}
        </Badge>
        <Button
          variant="secondary"
          size="sm"
          onClick={props.onRefresh}
          loading={props.fetching}
          loadingLabel="Refreshing"
          leftIcon={<RefreshCw size={13} aria-hidden="true" />}
        >
          Refresh
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={props.onAdd}
          leftIcon={<Plus size={14} aria-hidden="true" />}
        >
          Add airport
        </Button>
      </div>
    </section>
  );
}

export interface AirportsListCardProps {
  airports: AdminQueryState<AirportPublic[]>;
  failure: string | null;
  busy: boolean;
  pendingIds: ReadonlySet<string>;
  enabledOverrides: Record<string, boolean>;
  syncingId: string | null;
  coreEnabled: boolean;
  onToggleEnabled: (airport: AirportPublic, enabled: boolean) => void;
  onEdit: (airport: AirportPublic) => void;
  onSync: (airport: AirportPublic) => void;
  onTestAll: (airport: AirportPublic) => void;
  onDelete: (airport: AirportPublic) => void;
  onAdd: () => void;
}

/** The airport card: header, the two failure shapes, and the table. */
export function AirportsListCard(props: AirportsListCardProps): ReactNode {
  const { airports, failure } = props;
  return (
    <Card flush className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
        <CardTitle eyebrow={AIRPORT_LIST_EYEBROW} description={AIRPORT_LIST_DESCRIPTION}>
          {AIRPORT_LIST_TITLE}
        </CardTitle>
        <span className="flex items-center gap-1.5 text-[11px] leading-4 text-muted">
          <Waypoints size={12} aria-hidden="true" />
          Sync previews before it writes
        </span>
      </div>
      {airports.loading ? (
        <LoadingBlock label="Loading the airports" />
      ) : failure !== null ? (
        <div className="p-4">
          <ErrorState
            title={AIRPORTS_FAILURE_TITLE}
            message={failure}
            action={
              <Button size="sm" variant="secondary" onClick={airports.refresh}>
                Try again
              </Button>
            }
          />
        </div>
      ) : (
        <AirportListTable
          airports={airports.data ?? []}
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
          onAddAirport={props.onAdd}
        />
      )}
    </Card>
  );
}
