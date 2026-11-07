'use client';

import { type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import type { AdminQueryState } from '@/components/console/use-admin-query';
import { NodeBulkBar } from '@/components/console/airports/NodeBulkBar';
import { NodeFilterBar } from '@/components/console/airports/NodeFilterBar';
import { NodeTable } from '@/components/console/airports/NodeTable';
import {
  NODES_DESCRIPTION, NODES_EYEBROW, NODES_FAILURE_TITLE, NODES_TITLE,
  describeDeleteAirport, type NodeFilterValues,
} from '@/components/console/airports/airport-copy';
import type { SelectionState } from '@/components/console/airports/airport-workbench';
import type { AirportNodePublic, AirportPublic } from '@/components/console/types';

/**
 * The node half of `/console/airports`: the node card, its body and the two delete dialogs.
 *
 * Same rule as the airport card: props in, elements out, no query and no write.
 */

/** The body of the node card: the three failure shapes plus the table. */
export function NodesBody(props: {
  nodes: AdminQueryState<AirportNodePublic[]>;
  failure: string | null;
  airportCount: number;
  shown: AirportNodePublic[];
  selection: SelectionState;
  pendingIds: ReadonlySet<string>;
  coreEnabled: boolean;
  filtered: boolean;
  busy: boolean;
  onAdd: () => void;
  onToggleSelected: (node: AirportNodePublic, selected: boolean) => void;
  onToggleAll: (selected: boolean) => void;
  onToggleEnabled: (node: AirportNodePublic, enabled: boolean) => void;
  onOpenDetail: (node: AirportNodePublic) => void;
  onTestOne: (node: AirportNodePublic) => void;
  onDelete: (node: AirportNodePublic) => void;
}): ReactNode {
  if (props.nodes.loading) return <LoadingBlock label="Loading the egress nodes" />;
  if (props.failure !== null) {
    return (
      <div className="p-4">
        <ErrorState
          title={NODES_FAILURE_TITLE}
          message={props.failure}
          action={
            <Button size="sm" variant="secondary" onClick={props.nodes.refresh}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }
  if (props.airportCount === 0) {
    return (
      <EmptyState
        title="No airport to show"
        description="Add an airport subscription first; its nodes are what this table lists."
        action={
          <Button variant="primary" size="sm" onClick={props.onAdd}>
            Add airport
          </Button>
        }
      />
    );
  }
  return (
    <NodeTable
      nodes={props.shown}
      selectedIds={props.selection.ids}
      pendingIds={props.pendingIds}
      coreEnabled={props.coreEnabled}
      filtered={props.filtered}
      busy={props.busy}
      onToggleSelected={props.onToggleSelected}
      onToggleAll={props.onToggleAll}
      onToggleEnabled={props.onToggleEnabled}
      onOpenDetail={props.onOpenDetail}
      onTestOne={props.onTestOne}
      onDelete={props.onDelete}
    />
  );
}

export interface NodesCardProps {
  filters: NodeFilterValues;
  airports: readonly AirportPublic[];
  fetching: boolean;
  selection: SelectionState;
  shownCount: number;
  collecting: boolean;
  busy: boolean;
  progress: { done: number; total: number } | null;
  onFilterChange: (patch: Partial<NodeFilterValues>) => void;
  onFilterReset: () => void;
  onSelectAllLoaded: () => void;
  onSelectAllMatching: () => void;
  onBulk: (verb: 'enable' | 'disable' | 'delete') => void;
  onTestSelected: () => void;
  onCancelTest: () => void;
  onClearSelection: () => void;
  body: ReactNode;
}

/** The node card: header, filters, the bulk bar (while a selection exists) and the table. */
export function NodesCard(props: NodesCardProps): ReactNode {
  return (
    <Card flush className="overflow-hidden">
      <div className="border-b border-border p-4">
        <CardTitle eyebrow={NODES_EYEBROW} description={NODES_DESCRIPTION}>
          {NODES_TITLE}
        </CardTitle>
      </div>
      <NodeFilterBar
        values={props.filters}
        airports={props.airports}
        disabled={props.fetching}
        onChange={props.onFilterChange}
        onReset={props.onFilterReset}
      />
      {props.selection.ids.size > 0 ? (
        <NodeBulkBar
          count={props.selection.ids.size}
          loadedCount={props.shownCount}
          matchingTotal={props.selection.allMatching ? props.selection.ids.size : props.shownCount}
          allMatchingSelected={props.selection.allMatching}
          collecting={props.collecting}
          busy={props.busy}
          progress={props.progress}
          onSelectAllLoaded={props.onSelectAllLoaded}
          onSelectAllMatching={props.onSelectAllMatching}
          onEnable={() => {
            props.onBulk('enable');
          }}
          onDisable={() => {
            props.onBulk('disable');
          }}
          onTest={props.onTestSelected}
          onDelete={() => {
            props.onBulk('delete');
          }}
          onCancelTest={props.onCancelTest}
          onClear={props.onClearSelection}
        />
      ) : null}
      {props.body}
    </Card>
  );
}

/**
 * The two destructive confirmations of the node workbench.
 *
 * Split out of the panel so the orchestration stays readable, and so the wording of a
 * deletion lives in one place: an airport delete cascades to its nodes and to every provider
 * binding, a node delete is reversible by the next sync.
 */
export function DeleteDialogs(props: {
  airport: AirportPublic | null;
  node: AirportNodePublic | null;
  busy: boolean;
  errorText: string | null;
  onConfirmAirport: () => void;
  onCancelAirport: () => void;
  onConfirmNode: (node: AirportNodePublic) => void;
  onCancelNode: () => void;
}): ReactNode {
  return (
    <>
      <ConfirmDialog
        open={props.airport !== null}
        title="Delete this airport?"
        description={props.airport === null ? '' : describeDeleteAirport(props.airport)}
        confirmLabel="Delete airport"
        destructive
        busy={props.busy}
        error={props.errorText}
        onConfirm={props.onConfirmAirport}
        onCancel={props.onCancelAirport}
      />
      <ConfirmDialog
        open={props.node !== null}
        title="Delete this node?"
        description={
          props.node === null
            ? ''
            : `${props.node.name} is removed from the pool. A subscription sync can import it again.`
        }
        confirmLabel="Delete node"
        destructive
        busy={props.busy}
        error={props.errorText}
        onConfirm={() => {
          if (props.node !== null) props.onConfirmNode(props.node);
        }}
        onCancel={props.onCancelNode}
      />
    </>
  );
}
