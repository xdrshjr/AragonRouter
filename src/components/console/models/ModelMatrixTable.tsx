'use client';

import type { ReactNode } from 'react';
import { Boxes, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from '@/components/ui/Table';
import { formatDateTime } from '@/components/console/format';
import { USER_TIERS, type ModelPublic, type UserTier } from '@/components/console/types';
import {
  TIER_COLUMN_HINTS,
  TIER_COLUMN_LABELS,
  describeAllowedTiers,
  grantCellKey,
} from '@/components/console/models/model-copy';

export interface ModelMatrixTableProps {
  rows: readonly ModelPublic[];
  /** Cells whose `PUT .../grants` is in flight, keyed by `grantCellKey`. */
  pendingCells: ReadonlySet<string>;
  /** Catalog rows whose `PATCH` is in flight. */
  pendingEnabled: ReadonlySet<string>;
  onToggleGrant: (row: ModelPublic, tier: UserTier, allowed: boolean) => void;
  onToggleEnabled: (row: ModelPublic, enabled: boolean) => void;
  /** Empty-state action: opens the "add a model" dialog owned by the panel. */
  onAddModel: () => void;
}

/**
 * The authorization matrix: one row per model, one switch per tier.
 *
 * Presentational on purpose - it owns no request and no state, so the panel decides
 * what a toggle means (write, roll back, toast) and this table only reports the click.
 * `aria-label` on every switch names the model and the tier, because a screen reader
 * user must not have to count columns to know which cell they are on.
 */
export function ModelMatrixTable({
  rows,
  pendingCells,
  pendingEnabled,
  onToggleGrant,
  onToggleEnabled,
  onAddModel,
}: ModelMatrixTableProps): ReactNode {
  return (
    <Table minWidth={880} caption="Model authorization matrix">
      <TableHeader>
        <TableRow>
          <TableHead>Model</TableHead>
          <TableHead>Provider</TableHead>
          <TableHead>Enabled</TableHead>
          {USER_TIERS.map((tier) => (
            <TableHead key={tier} align="center" title={TIER_COLUMN_HINTS[tier]}>
              {TIER_COLUMN_LABELS[tier]}
            </TableHead>
          ))}
          <TableHead>Tiers open</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={7}>
            <EmptyState
              compact
              icon={<Boxes size={18} aria-hidden="true" />}
              title="No models in the catalog yet"
              description={
                'Sync the catalog from your enabled upstreams, or add a model by hand. ' +
                'A new model starts open for all three tiers.'
              }
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onAddModel}
                  leftIcon={<Plus size={14} aria-hidden="true" />}
                >
                  Add a model
                </Button>
              }
            />
          </TableMessage>
        ) : (
          rows.map((row) => (
            <ModelRow
              key={row.id}
              row={row}
              pendingCells={pendingCells}
              enabledPending={pendingEnabled.has(row.id)}
              onToggleGrant={onToggleGrant}
              onToggleEnabled={onToggleEnabled}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}

interface ModelRowProps {
  row: ModelPublic;
  pendingCells: ReadonlySet<string>;
  enabledPending: boolean;
  onToggleGrant: (row: ModelPublic, tier: UserTier, allowed: boolean) => void;
  onToggleEnabled: (row: ModelPublic, enabled: boolean) => void;
}

function ModelRow({
  row,
  pendingCells,
  enabledPending,
  onToggleGrant,
  onToggleEnabled,
}: ModelRowProps): ReactNode {
  const openTiers = describeAllowedTiers(row);
  return (
    <TableRow hover>
      <TableCell className="max-w-[18rem]">
        <span className="block truncate text-xs text-text" title={row.modelId}>
          <span className="mono">{row.modelId}</span>
        </span>
        {row.note ? (
          <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted" title={row.note}>
            {row.note}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="max-w-[10rem]">
        {row.provider ? (
          <span className="block truncate text-muted" title={row.provider}>
            {row.provider}
          </span>
        ) : (
          <span className="text-xs text-muted">—</span>
        )}
      </TableCell>
      <TableCell>
        <Switch
          size="sm"
          checked={row.enabled}
          pending={enabledPending}
          label={`Model ${row.modelId} available to the relay`}
          onCheckedChange={(checked) => {
            onToggleEnabled(row, checked);
          }}
        />
      </TableCell>
      {USER_TIERS.map((tier) => (
        <TableCell key={tier} align="center">
          <span className="flex items-center justify-center">
            <Switch
              size="sm"
              checked={row.grants[tier]}
              pending={pendingCells.has(grantCellKey(row.id, tier))}
              label={`${TIER_COLUMN_LABELS[tier]} keys may call ${row.modelId}`}
              onCheckedChange={(checked) => {
                onToggleGrant(row, tier, checked);
              }}
            />
          </span>
        </TableCell>
      ))}
      <TableCell className="whitespace-nowrap">
        <span className="flex items-center gap-1.5">
          <Badge tone={row.enabled ? 'success' : 'neutral'} dot>
            {row.enabled ? 'On' : 'Off'}
          </Badge>
          <span className="text-[11px] leading-4 text-muted" title={formatDateTime(row.createdAt)}>
            {openTiers}
          </span>
        </span>
      </TableCell>
    </TableRow>
  );
}
