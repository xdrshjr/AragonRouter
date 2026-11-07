'use client';

import type { ReactNode } from 'react';
import { Eye, Trash2, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { EmptyState } from '@/components/ui/EmptyState';
import { Switch } from '@/components/ui/Switch';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableMessage, TableRow,
} from '@/components/ui/Table';
import type { AirportNodePublic } from '@/components/console/types';
import {
  NODES_CORE_REQUIRED_DESCRIPTION, NODES_CORE_REQUIRED_TITLE, NODES_EMPTY_DESCRIPTION,
  NODES_EMPTY_TITLE, NODES_FILTER_EMPTY_DESCRIPTION, NODES_FILTER_EMPTY_TITLE,
  allNodesUnsupported, describeEndpoint, describeLastCheck, describeLatency, describeNodeHealth,
  protocolHint, protocolLabel,
} from '@/components/console/airports/airport-copy';

export interface NodeTableProps {
  nodes: readonly AirportNodePublic[];
  /** Rows whose checkbox is ticked. */
  selectedIds: ReadonlySet<string>;
  /** Rows whose enable switch is being written right now. */
  pendingIds: ReadonlySet<string>;
  /** False when the core engine is off, which is what makes an all-unsupported pool empty. */
  coreEnabled: boolean;
  /** True when a filter is active, so an empty table is "no match" and not "no nodes". */
  filtered: boolean;
  /** True while a bulk action or a test run is in flight. */
  busy: boolean;
  onToggleSelected: (node: AirportNodePublic, selected: boolean) => void;
  onToggleAll: (selected: boolean) => void;
  onToggleEnabled: (node: AirportNodePublic, enabled: boolean) => void;
  onOpenDetail: (node: AirportNodePublic) => void;
  onTestOne: (node: AirportNodePublic) => void;
  onDelete: (node: AirportNodePublic) => void;
}

/** The three empty states of the node area, in the order the operator can cause them. */
function describeEmptyState(
  nodes: readonly AirportNodePublic[],
  filtered: boolean,
  coreEnabled: boolean,
): { title: string; description: string } {
  if (nodes.length > 0 && !coreEnabled && allNodesUnsupported(nodes)) {
    return { title: NODES_CORE_REQUIRED_TITLE, description: NODES_CORE_REQUIRED_DESCRIPTION };
  }
  return filtered
    ? { title: NODES_FILTER_EMPTY_TITLE, description: NODES_FILTER_EMPTY_DESCRIPTION }
    : { title: NODES_EMPTY_TITLE, description: NODES_EMPTY_DESCRIPTION };
}

/** The health cell: word, tooltip and screen-reader sentence - never colour alone. */
function HealthBadge({ node }: { node: AirportNodePublic }): ReactNode {
  const health = describeNodeHealth(node.health);
  return (
    <Badge tone={health.tone} dot title={health.title}>
      {health.label}
      <span className="sr-only">{` — ${health.srText}`}</span>
    </Badge>
  );
}

/** The identity cells of one node: name, group, protocol badge, endpoint. */
function NodeIdentityCells({ node }: { node: AirportNodePublic }): ReactNode {
  return (
    <>
      <TableCell className="max-w-[16rem]">
        <span className="block truncate text-sm text-text" title={node.name}>
          {node.name}
        </span>
        {node.groupName !== null ? (
          <span className="block truncate text-[11px] leading-4 text-muted" title={node.groupName}>
            {node.groupName}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <Badge tone="neutral" mono title={protocolHint(node.protocol)}>
          {protocolLabel(node.protocol)}
        </Badge>
        {node.engine === 'unsupported' ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-warning">needs core</span>
        ) : null}
      </TableCell>
      <TableCell className="max-w-[16rem]">
        <span className="mono block truncate text-xs text-muted" title={describeEndpoint(node)}>
          {describeEndpoint(node)}
        </span>
      </TableCell>
    </>
  );
}

interface NodeRowProps
  extends Omit<NodeTableProps, 'nodes' | 'filtered' | 'coreEnabled' | 'onToggleAll'> {
  node: AirportNodePublic;
}

/** One node. Split out so the body stays a mapping rather than a 60-line cell tree. */
function NodeRow(props: NodeRowProps): ReactNode {
  const { node, selectedIds, pendingIds, busy } = props;
  const health = describeNodeHealth(node.health);
  const lastCheck = describeLastCheck(node);
  return (
    <TableRow hover>
      <TableCell>
        <Checkbox
          checked={selectedIds.has(node.id)}
          disabled={busy}
          label={`Select ${node.name}`}
          onCheckedChange={(selected) => {
            props.onToggleSelected(node, selected);
          }}
        />
      </TableCell>
      <NodeIdentityCells node={node} />
      <TableCell>
        <HealthBadge node={node} />
        {node.consecutiveFailures > 0 ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-muted">
            {`${node.consecutiveFailures} failures`}
          </span>
        ) : null}
      </TableCell>
      <TableCell align="right" numeric className="whitespace-nowrap text-muted">
        {describeLatency(node)}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="text-xs text-muted" title={lastCheck.title}>
          {lastCheck.text}
        </span>
      </TableCell>
      <TableCell align="center">
        <Switch
          size="sm"
          checked={node.enabled}
          pending={pendingIds.has(node.id)}
          label={`${node.enabled ? 'Disable' : 'Enable'} ${node.name}`}
          onCheckedChange={(enabled) => {
            props.onToggleEnabled(node, enabled);
          }}
        />
      </TableCell>
      <TableCell align="right">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            title={health.title}
            onClick={() => {
              props.onTestOne(node);
            }}
            leftIcon={<Zap size={13} aria-hidden="true" />}
          >
            Test
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              props.onOpenDetail(node);
            }}
            leftIcon={<Eye size={13} aria-hidden="true" />}
          >
            Details
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={`Delete ${node.name}`}
            onClick={() => {
              props.onDelete(node);
            }}
            leftIcon={<Trash2 size={13} aria-hidden="true" />}
          >
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * The node table of one selection.
 *
 * Pure presentation: every value comes from `airport-copy.ts` and every action is a callback
 * the panel wires to the typed client. The three empty states are decided here rather than
 * in the panel because they depend only on the rows, the filter flag and the engine state -
 * and because that keeps them renderable in a test without a DOM.
 */
export function NodeTable(props: NodeTableProps): ReactNode {
  const { nodes, selectedIds, busy, onToggleAll } = props;
  const empty = describeEmptyState(nodes, props.filtered, props.coreEnabled);
  const showRows = nodes.length > 0 && empty.title !== NODES_CORE_REQUIRED_TITLE;
  const allSelected = nodes.length > 0 && nodes.every((node) => selectedIds.has(node.id));
  const someSelected = nodes.some((node) => selectedIds.has(node.id));
  return (
    <Table minWidth={1100} caption="Egress nodes">
      <TableHeader>
        <TableRow>
          <TableHead>
            <Checkbox
              checked={allSelected}
              indeterminate={!allSelected && someSelected}
              disabled={busy || nodes.length === 0}
              label="Select every node on this page"
              onCheckedChange={onToggleAll}
            />
          </TableHead>
          <TableHead>Name</TableHead>
          <TableHead>Protocol</TableHead>
          <TableHead>Endpoint</TableHead>
          <TableHead>Health</TableHead>
          <TableHead align="right">Latency</TableHead>
          <TableHead>Last check</TableHead>
          <TableHead align="center">Enabled</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {showRows ? (
          nodes.map((node) => (
            <NodeRow
              key={node.id}
              node={node}
              selectedIds={selectedIds}
              pendingIds={props.pendingIds}
              busy={busy}
              onToggleSelected={props.onToggleSelected}
              onToggleEnabled={props.onToggleEnabled}
              onOpenDetail={props.onOpenDetail}
              onTestOne={props.onTestOne}
              onDelete={props.onDelete}
            />
          ))
        ) : (
          <TableMessage colSpan={9}>
            <EmptyState compact title={empty.title} description={empty.description} />
          </TableMessage>
        )}
      </TableBody>
    </Table>
  );
}
