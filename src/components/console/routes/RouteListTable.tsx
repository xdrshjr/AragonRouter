'use client';

import type { ReactNode } from 'react';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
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
import type { ModelRoutePublic } from '@/components/console/types';
import {
  ROUTES_EMPTY_TITLE,
  countUnavailableTargets,
  describePoolProtocols,
  describeRouteStatus,
  describeRouteUpdatedAt,
  describeRoutingSummary,
  describeTargetSummary,
  hasSystemPrompt,
  strategyLabel,
  TARGET_SUMMARY_HINT,
} from '@/components/console/routes/route-copy';

export interface RouteListTableProps {
  routes: readonly ModelRoutePublic[];
  /** Routes whose enable switch is being written right now. */
  pendingIds: ReadonlySet<string>;
  /** Confirmed switch writes that the fetched row may not show yet. */
  enabledOverrides: Readonly<Record<string, boolean | undefined>>;
  onToggleEnabled: (route: ModelRoutePublic, enabled: boolean) => void;
  onEdit: (route: ModelRoutePublic) => void;
  onPreview: (route: ModelRoutePublic) => void;
  onDelete: (route: ModelRoutePublic) => void;
  onAddRoute: () => void;
}

/**
 * The route list: one row per client-visible model name.
 *
 * Pure presentation - every value is formatted by `route-copy.ts` and every action is a
 * callback the panel wires to the typed client. The enable switch is the only control
 * that writes directly from the table, and it is confirmed by the server before the panel
 * treats it as done (the panel rolls a rejected write back).
 *
 * `enabledOverrides` exists for the same reason it does in the model matrix: a switch that
 * was just accepted must not snap back to the fetched value while the follow-up list
 * request is still in flight.
 */
export function RouteListTable({
  routes,
  pendingIds,
  enabledOverrides,
  onToggleEnabled,
  onEdit,
  onPreview,
  onDelete,
  onAddRoute,
}: RouteListTableProps): ReactNode {
  return (
    <Table minWidth={960} caption="Model routes">
      <TableHeader>
        <TableRow>
          <TableHead>Public model name</TableHead>
          <TableHead>Display name</TableHead>
          <TableHead>Strategy</TableHead>
          <TableHead title={TARGET_SUMMARY_HINT}>Target pool</TableHead>
          <TableHead align="center">Enabled</TableHead>
          <TableHead>Updated</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {routes.length === 0 ? (
          <TableMessage colSpan={7}>
            <div className="flex flex-col items-center gap-3 py-4">
              <span className="text-sm font-medium text-text">{ROUTES_EMPTY_TITLE}</span>
              <Button variant="primary" size="sm" onClick={onAddRoute}>
                Add a route
              </Button>
            </div>
          </TableMessage>
        ) : (
          routes.map((route) => (
            <RouteRow
              key={route.id}
              route={route}
              enabled={enabledOverrides[route.id] ?? route.enabled}
              pending={pendingIds.has(route.id)}
              onToggleEnabled={onToggleEnabled}
              onEdit={onEdit}
              onPreview={onPreview}
              onDelete={onDelete}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}

interface RouteRowProps {
  route: ModelRoutePublic;
  enabled: boolean;
  pending: boolean;
  onToggleEnabled: (route: ModelRoutePublic, enabled: boolean) => void;
  onEdit: (route: ModelRoutePublic) => void;
  onPreview: (route: ModelRoutePublic) => void;
  onDelete: (route: ModelRoutePublic) => void;
}

/** One route. Split out so the table body stays a mapping and not a 60-line cell tree. */
function RouteRow({
  route,
  enabled,
  pending,
  onToggleEnabled,
  onEdit,
  onPreview,
  onDelete,
}: RouteRowProps): ReactNode {
  const status = describeRouteStatus({ ...route, enabled });
  const unavailable = countUnavailableTargets(route);
  return (
    <TableRow hover>
      <TableCell>
        <span
          className="mono block max-w-[18rem] truncate text-xs text-text"
          title={route.publicModelId}
        >
          {route.publicModelId}
        </span>
        {route.description !== null ? (
          <span
            className="mt-0.5 block max-w-[18rem] truncate text-[11px] text-muted"
            title={route.description}
          >
            {route.description}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <span className="block max-w-[14rem] truncate text-sm text-text" title={route.displayName}>
          {route.displayName}
        </span>
        <span className="mt-0.5 flex items-center gap-1">
          <Badge tone={hasSystemPrompt(route) ? 'info' : 'neutral'} size="sm">
            {hasSystemPrompt(route) ? 'system prompt' : 'no prompt'}
          </Badge>
        </span>
      </TableCell>
      <TableCell>
        <Badge tone="brand" mono>
          {strategyLabel(route.strategy)}
        </Badge>
        <span className="mt-0.5 block text-[11px] leading-4 text-muted">
          {describeRoutingSummary(route)}
        </span>
      </TableCell>
      <TableCell>
        <span className="block text-xs text-text">{describeTargetSummary(route)}</span>
        <span className="mt-0.5 block text-[11px] leading-4 text-muted">
          {describePoolProtocols(route)}
        </span>
      </TableCell>
      <TableCell align="center">
        <div className="flex flex-col items-center gap-1">
          <Switch
            size="sm"
            checked={enabled}
            pending={pending}
            label={`${enabled ? 'Disable' : 'Enable'} ${route.publicModelId}`}
            onCheckedChange={(next) => {
              onToggleEnabled(route, next);
            }}
          />
          <Badge tone={status.tone} size="sm" dot>
            {status.label}
          </Badge>
        </div>
      </TableCell>
      <TableCell>
        <span className="text-xs text-muted">{describeRouteUpdatedAt(route)}</span>
      </TableCell>
      <TableCell align="right">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onPreview(route);
            }}
            leftIcon={<Eye size={13} aria-hidden="true" />}
          >
            Preview
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onEdit(route);
            }}
            leftIcon={<Pencil size={13} aria-hidden="true" />}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onDelete(route);
            }}
            leftIcon={<Trash2 size={13} aria-hidden="true" />}
          >
            Delete
          </Button>
        </div>
        {unavailable > 0 ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-warning">
            {unavailable} target{unavailable === 1 ? '' : 's'} switched off
          </span>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
