'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
} from '@/components/auth/messages';
import { useI18n } from '@/i18n/LocaleProvider';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  bulkAirportNodes, deleteAirport, getEgressStatus, isUnauthorized, listAirportNodeIds,
  listAirportNodes, listAirports, restartEgressCore, testAirport,
} from '@/components/console/api';
import type {
  AirportNodePublic, AirportPublic,
} from '@/components/console/types';
import { AirportFormDialog } from '@/components/console/airports/AirportFormDialog';
import {
  AirportsHeader, AirportsListCard,
} from '@/components/console/airports/AirportsPageSections';
import {
  DeleteDialogs, NodesBody, NodesCard,
} from '@/components/console/airports/AirportsNodesSections';
import { EgressEngineCard } from '@/components/console/airports/EgressEngineCard';
import { NodeDetailDialog } from '@/components/console/airports/NodeDetailDialog';
import { SyncReportDialog } from '@/components/console/airports/SyncReportDialog';
import {
  EMPTY_NODE_FILTERS, POOL_FOOTER_NOTE, describeAirportFailure, describeBulkResult,
  describeDeletedAirport, describeRestartedEngine, describeSavedAirport, describeTestSummary,
  filterNodesForView, isNodeFilterActive, toNodeQuery,
  type NodeFilterValues,
} from '@/components/console/airports/airport-copy';
import {
  useAirportWrites, useNodeTests, useNodeWrites, usePendingSet, useSyncFlow,
  type NodeResult, type SelectionState,
} from '@/components/console/airports/airport-workbench';

/** The airport form's target: a new airport, or the one being edited. */
interface FormTarget {
  mode: 'create' | 'edit';
  airport: AirportPublic | null;
}

/** Apply the local overlays (confirmed switches, fresh test answers) to fetched rows. */
function viewNodes(
  nodes: readonly AirportNodePublic[],
  overrides: Readonly<Record<string, boolean>>,
  results: Readonly<Record<string, NodeResult>>,
): AirportNodePublic[] {
  return nodes.map((node) => {
    const next = { ...node };
    const enabled = overrides[node.id];
    const result = results[node.id];
    if (enabled !== undefined) next.enabled = enabled;
    if (result !== undefined) {
      next.health = result.health;
      next.lastLatencyMs = result.latencyMs;
      next.lastCheckedAt = result.checkedAt;
    }
    return next;
  });
}

/**
 * `/console/airports` - the airport egress console (C-EGRESS).
 *
 * Identity comes from `useAuth()` only and is checked before any querying component exists:
 * a guest is asked to sign in, a `member` is told an administrator is required, and neither
 * issues a request to `/api/admin/**`. The shell already masks this page (the nav entry is
 * `adminOnly`); this is the panel's own guarantee, not a second guess at the role.
 */
export function AirportsPanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') return <LoadingBlock label="Checking your access" />;
  if (!auth.isAdmin) {
    return (
      <Card className="px-6 py-10 text-center">
        <span
          className={
            'mx-auto flex h-11 w-11 items-center justify-center rounded-full ' +
            'border border-warning/40 bg-[color:var(--warning-soft)] text-warning'
          }
        >
          <ShieldAlert size={18} aria-hidden="true" />
        </span>
        <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
          {t(ADMIN_REQUIRED_TITLE_KEY)}
        </h2>
        <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
          {auth.isGuest
            ? 'Sign in with an administrator account to manage airport subscriptions and egress nodes.'
            : t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
        </p>
        <div className="mt-5 flex justify-center">
          <Button
            variant="primary"
            onClick={() => {
              auth.openLogin('login');
            }}
          >
            {auth.isGuest ? 'Sign in' : 'Sign in with another account'}
          </Button>
        </div>
      </Card>
    );
  }
  return <AirportsAdminPanel />;
}

/**
 * The administrator view: two lists, one engine card and the dialogs behind them.
 *
 * Every write is confirmed by the server before the panel treats it as done, and the two
 * overlays keep a switch from lying while its own refresh is in flight - a rejected write is
 * rolled back and reported in a danger toast. The pieces it reaches for live next door:
 * `airport-workbench.ts` owns the writes, `AirportsPageSections.tsx` owns the layout.
 */
function AirportsAdminPanel(): ReactNode {
  const toast = useToast();
  const airports = useAdminQuery(useCallback((signal: AbortSignal) => listAirports({}, signal), []), []);
  const egress = useAdminQuery(getEgressStatus, []);
  const action = useAsyncAction();
  const pending = usePendingSet();
  const [filters, setFilters] = useState<NodeFilterValues>(EMPTY_NODE_FILTERS);
  const [selection, setSelection] = useState<SelectionState>({ ids: new Set(), allMatching: false });
  const [formTarget, setFormTarget] = useState<FormTarget | null>(null);
  const [detailNode, setDetailNode] = useState<AirportNodePublic | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AirportPublic | null>(null);
  const [deleteNodeTarget, setDeleteNodeTarget] = useState<AirportNodePublic | null>(null);

  const targets = useMemo(() => {
    const rows = airports.data ?? [];
    return filters.airportId.length > 0 ? rows.filter((row) => row.id === filters.airportId) : rows;
  }, [airports.data, filters.airportId]);
  const nodes = useAdminQuery(
    useCallback(
      async (signal: AbortSignal) => {
        if (targets.length === 0) return [];
        const pages = await Promise.all(
          targets.map((airport) => listAirportNodes(airport.id, toNodeQuery(filters), signal)),
        );
        return pages.flatMap((page) => page.data);
      },
      [targets, filters],
    ),
    [targets, filters],
  );

  useSessionExpiryRedirect(airports.error);
  useSessionExpiryRedirect(egress.error);
  useSessionExpiryRedirect(nodes.error);
  useSessionExpiryRedirect(action.error);

  const refresh = useCallback(() => {
    airports.refresh();
    nodes.refresh();
    egress.refresh();
  }, [airports, nodes, egress]);
  const airportWrites = useAirportWrites(pending, airports.refresh);
  const nodeWrites = useNodeWrites(pending, nodes.refresh);
  const sync = useSyncFlow(refresh);
  const tests = useNodeTests(nodeWrites.setResult);
  const resetAirportOverrides = airportWrites.reset;
  const resetNodeOverrides = nodeWrites.reset;

  // A fresh list is the authority: drop the overlays so a change made elsewhere (another
  // administrator, a scheduled sync) is never shadowed by this tab.
  useEffect(() => {
    resetAirportOverrides();
  }, [airports.data, resetAirportOverrides]);
  useEffect(() => {
    resetNodeOverrides();
  }, [nodes.data, resetNodeOverrides]);

  const rows = useMemo(() => filterNodesForView(nodes.data ?? [], filters), [nodes.data, filters]);
  const shown = useMemo(
    () => viewNodes(rows, nodeWrites.enabledOverrides, nodeWrites.results),
    [rows, nodeWrites.enabledOverrides, nodeWrites.results],
  );
  const clearSelection = useCallback(() => {
    setSelection({ ids: new Set(), allMatching: false });
  }, []);

  const runBulk = useCallback(
    async (verb: 'enable' | 'disable' | 'delete') => {
      const ids = [...selection.ids];
      if (ids.length === 0) return;
      const result = await action.run(() => bulkAirportNodes({ action: verb, ids }));
      if (result === null) return;
      clearSelection();
      refresh();
      toast.push(describeBulkResult(verb, result.affected));
    },
    [action, clearSelection, refresh, selection.ids, toast],
  );

  const selectAllMatching = useCallback(async () => {
    try {
      const pages = await Promise.all(
        targets.map((airport) => listAirportNodeIds(airport.id, toNodeQuery(filters))),
      );
      setSelection({ ids: new Set(pages.flatMap((page) => page.ids)), allMatching: true });
    } catch (cause) {
      toast.push({
        title: 'Selection failed',
        description: describeAirportFailure(cause),
        tone: 'danger',
      });
    }
  }, [filters, targets, toast]);

  const confirmDeleteAirport = useCallback(async () => {
    const target = deleteTarget;
    if (target === null) return;
    const done = await action.run(async () => {
      await deleteAirport(target.id);
      return true;
    });
    if (done === null) return;
    setDeleteTarget(null);
    action.reset();
    refresh();
    const described = describeDeletedAirport(target);
    toast.push({ title: described.title, description: described.description, tone: 'success' });
  }, [action, deleteTarget, refresh, toast]);

  const restart = useCallback(async () => {
    const status = await action.run(() => restartEgressCore('console'));
    if (status === null) return;
    toast.push(describeRestartedEngine(status.core.running));
    egress.refresh();
  }, [action, egress, toast]);

  const testAll = useCallback(
    async (airport: AirportPublic) => {
      const summary = await action.run(() => testAirport(airport.id, {}));
      if (summary === null) return;
      toast.push(describeTestSummary(summary));
      nodes.refresh();
    },
    [action, nodes, toast],
  );

  const deleteOneNode = useCallback(
    async (nodeId: string) => {
      const result = await action.run(() => bulkAirportNodes({ action: 'delete', ids: [nodeId] }));
      if (result === null) return;
      refresh();
      toast.push(describeBulkResult('delete', result.affected));
    },
    [action, refresh, toast],
  );

  const airportsFailure =
    airports.error !== null && !isUnauthorized(airports.error)
      ? describeAirportFailure(airports.error)
      : null;
  const nodesFailure =
    nodes.error !== null && !isUnauthorized(nodes.error)
      ? describeAirportFailure(nodes.error)
      : null;
  const openCreate = () => {
    setFormTarget({ mode: 'create', airport: null });
  };

  return (
    <div className="space-y-4">
      <AirportsHeader
        count={(airports.data ?? []).length}
        fetching={airports.fetching}
        onRefresh={refresh}
        onAdd={openCreate}
      />
      <EgressEngineCard
        status={egress.data}
        loading={egress.loading}
        error={egress.error === null ? null : describeAirportFailure(egress.error)}
        pending={action.pending}
        onRestart={() => void restart()}
        onRefresh={egress.refresh}
      />
      <AirportsListCard
        airports={airports}
        failure={airportsFailure}
        busy={action.pending}
        pendingIds={pending.pendingIds}
        enabledOverrides={airportWrites.enabledOverrides}
        syncingId={sync.target !== null && sync.target.report === null ? sync.target.airport.id : null}
        coreEnabled={egress.data?.core.enabled === true}
        onToggleEnabled={airportWrites.toggle}
        onEdit={(airport) => setFormTarget({ mode: 'edit', airport })}
        onSync={sync.start}
        onTestAll={(airport) => void testAll(airport)}
        onDelete={(airport) => {
          action.reset();
          setDeleteTarget(airport);
        }}
        onAdd={openCreate}
      />
      <NodesCard
        filters={filters}
        airports={airports.data ?? []}
        fetching={nodes.fetching}
        selection={selection}
        shownCount={shown.length}
        collecting={action.pending}
        busy={action.pending}
        progress={tests.progress}
        onFilterChange={(patch) => {
          setFilters((current) => ({ ...current, ...patch }));
          clearSelection();
        }}
        onFilterReset={() => setFilters(EMPTY_NODE_FILTERS)}
        onSelectAllLoaded={() => {
          setSelection({ ids: new Set(shown.map((node) => node.id)), allMatching: false });
        }}
        onSelectAllMatching={() => void selectAllMatching()}
        onBulk={(verb) => void runBulk(verb)}
        onTestSelected={() => tests.run([...selection.ids])}
        onCancelTest={tests.cancel}
        onClearSelection={clearSelection}
        body={
          <NodesBody
            nodes={nodes}
            failure={nodesFailure}
            airportCount={(airports.data ?? []).length}
            shown={shown}
            selection={selection}
            pendingIds={pending.pendingIds}
            coreEnabled={egress.data?.core.enabled === true}
            filtered={isNodeFilterActive(filters)}
            busy={action.pending}
            onAdd={openCreate}
            onToggleSelected={(node, selected) => {
              setSelection((current) => {
                const ids = new Set(current.ids);
                if (selected) ids.add(node.id);
                else ids.delete(node.id);
                return { ids, allMatching: false };
              });
            }}
            onToggleAll={(selected) => {
              setSelection({
                ids: selected ? new Set(shown.map((node) => node.id)) : new Set(),
                allMatching: false,
              });
            }}
            onToggleEnabled={nodeWrites.toggle}
            onOpenDetail={setDetailNode}
            onTestOne={(node) => {
              tests.run([node.id]);
            }}
            onDelete={setDeleteNodeTarget}
          />
        }
      />

      <AirportFormDialog
        open={formTarget !== null}
        mode={formTarget?.mode ?? 'create'}
        airport={formTarget?.airport ?? null}
        onClose={() => setFormTarget(null)}
        onSaved={(airport, created, report) => {
          setFormTarget(null);
          refresh();
          const described = describeSavedAirport(created);
          toast.push({ title: described.title, description: described.description, tone: 'success' });
          if (report !== undefined) sync.show(airport, report);
        }}
      />
      <SyncReportDialog
        open={sync.target !== null}
        airportName={sync.target?.airport.name ?? null}
        report={sync.target?.report ?? null}
        pending={sync.applying}
        error={null}
        onApply={sync.target === null ? undefined : sync.apply}
        onClose={sync.close}
      />
      <NodeDetailDialog
        open={detailNode !== null}
        node={detailNode}
        onClose={() => setDetailNode(null)}
        onSaved={(node) => {
          setDetailNode(null);
          nodeWrites.setResult(node.id, {
            health: node.health,
            latencyMs: node.lastLatencyMs ?? 0,
            checkedAt: node.lastCheckedAt ?? '',
          });
          nodes.refresh();
        }}
      />
      <DeleteDialogs
        airport={deleteTarget}
        node={deleteNodeTarget}
        busy={action.pending}
        errorText={action.error === null ? null : describeAirportFailure(action.error)}
        onConfirmAirport={() => void confirmDeleteAirport()}
        onCancelAirport={() => {
          action.reset();
          setDeleteTarget(null);
        }}
        onConfirmNode={(node) => {
          setDeleteNodeTarget(null);
          void deleteOneNode(node.id);
        }}
        onCancelNode={() => {
          setDeleteNodeTarget(null);
        }}
      />
      <p className="text-[11px] leading-4 text-muted">{POOL_FOOTER_NOTE}</p>
    </div>
  );
}
