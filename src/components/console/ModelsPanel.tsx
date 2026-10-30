'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Download, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  getModelGrants,
  isAbortError,
  isUnauthorized,
  listModels,
  setModelGrant,
  syncModels,
  updateModel,
} from '@/components/console/api';
import {
  USER_TIERS,
  type ModelGrants,
  type ModelPublic,
  type UserTier,
} from '@/components/console/types';
import {
  MATRIX_DESCRIPTION,
  TIER_COLUMN_LABELS,
  describeModelFailure,
  describeSyncResult,
  grantCellKey,
  mergeModelOverrides,
  sortGrantIndex,
  toModelError,
  withGrantOverride,
  withoutGrantOverride,
  type EnabledOverrides,
  type GrantOverrides,
} from '@/components/console/models/model-copy';
import { ModelMatrixTable } from '@/components/console/models/ModelMatrixTable';
import { AddModelDialog } from '@/components/console/models/AddModelDialog';
import { ModelsAccessNotice } from '@/components/console/models/ModelsAccessNotice';
import { MeModelsPanel } from '@/components/console/me/MeModelsPanel';

/**
 * `/console/models`, routed by role (C-MODELS-WIRE + C-ME-API).
 *
 * Identity comes from `useAuth()` only (C-AUTH-CONTEXT). Three outcomes, decided
 * before any querying component is created:
 *   - a guest is asked to sign in (`ModelsAccessNotice`);
 *   - a signed-in `member` gets the read-only list of models their plan unlocks
 *     (`GET /api/me/models`, see `MeModelsPanel`) - the administrator matrix would
 *     answer 403 and leave the page blank;
 *   - an `admin` gets the matrix, the sync and the "add a model" dialog.
 */
export function ModelsPanel(): ReactNode {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return <LoadingBlock label="Checking your access" />;
  }
  if (!auth.isAdmin) {
    if (auth.user !== null) return <MeModelsPanel />;
    return (
      <ModelsAccessNotice
        isGuest={auth.isGuest}
        onSignIn={() => {
          auth.openLogin('login');
        }}
      />
    );
  }
  return <ModelsAdminPanel />;
}

/** Immutable helpers for the in-flight key sets (a `Set` in state must never be mutated). */
function withKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  next.add(key);
  return next;
}

function withoutKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  if (!set.has(key)) return set;
  const next = new Set(set);
  next.delete(key);
  return next;
}

/**
 * The administrator view: the matrix, the upstream sync and the "add a model" dialog.
 *
 * Every switch is written through the typed client and confirmed by the server before
 * the panel treats it as done: a rejected write is rolled back (the cell returns to the
 * value the catalog holds) and reported in a toast, so the matrix never shows a state
 * that only exists in the browser.
 */
function ModelsAdminPanel(): ReactNode {
  const toast = useToast();
  const catalog = useAdminQuery(listModels, []);
  const grantsIndex = useAdminQuery(getModelGrants, []);
  const sync = useAsyncAction();
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingCells, setPendingCells] = useState<ReadonlySet<string>>(new Set());
  const [pendingEnabled, setPendingEnabled] = useState<ReadonlySet<string>>(new Set());
  const [enabledOverrides, setEnabledOverrides] = useState<EnabledOverrides>({});
  const [grantOverrides, setGrantOverrides] = useState<GrantOverrides>({});

  useSessionExpiryRedirect(catalog.error);
  useSessionExpiryRedirect(grantsIndex.error);
  useSessionExpiryRedirect(sync.error);

  // A fresh catalog page is the authority: drop the confirmed-write overlay so an
  // external change (another administrator, a sync) is never shadowed by this tab.
  useEffect(() => {
    setEnabledOverrides({});
    setGrantOverrides({});
  }, [catalog.data]);

  const rows = useMemo(
    () => mergeModelOverrides(catalog.data ?? [], enabledOverrides, grantOverrides),
    [catalog.data, enabledOverrides, grantOverrides],
  );

  // Sorted and de-duplicated once, so the summary counts and the order it shows are
  // stable whatever order the server happened to build the index in.
  const index = useMemo(
    () => (grantsIndex.data ? sortGrantIndex(grantsIndex.data) : null),
    [grantsIndex.data],
  );

  const refreshAll = useCallback(() => {
    catalog.refresh();
    grantsIndex.refresh();
  }, [catalog, grantsIndex]);

  const toggleGrant = useCallback(
    async (row: ModelPublic, tier: UserTier, allowed: boolean) => {
      const key = grantCellKey(row.id, tier);
      setPendingCells((current) => withKey(current, key));
      try {
        const result = await setModelGrant(row.id, { tier, allowed });
        setGrantOverrides((current) =>
          withGrantOverride(current, row.id, result.tier, result.allowed),
        );
        toast.push({
          title: result.allowed ? 'Tier allowed' : 'Tier blocked',
          description: `${row.modelId}: ${TIER_COLUMN_LABELS[result.tier]} keys ${
            result.allowed ? 'may now call this model.' : 'are refused for this model.'
          }`,
          tone: 'success',
        });
        refreshAll();
      } catch (cause) {
        if (isAbortError(cause)) return;
        const failure = toModelError(cause, 'The tier grant could not be saved.');
        // Roll back only the cell that failed: another tier of the same model may
        // already hold a confirmed write that the fetched row does not show yet.
        setGrantOverrides((current) => withoutGrantOverride(current, row.id, tier));
        toast.push({
          title: 'Grant not saved',
          description: describeModelFailure(failure),
          tone: 'danger',
        });
      } finally {
        setPendingCells((current) => withoutKey(current, key));
      }
    },
    [refreshAll, toast],
  );

  const toggleEnabled = useCallback(
    async (row: ModelPublic, enabled: boolean) => {
      setPendingEnabled((current) => withKey(current, row.id));
      try {
        const saved = await updateModel(row.id, { enabled });
        setEnabledOverrides((current) => ({ ...current, [saved.id]: saved.enabled }));
        toast.push({
          title: saved.enabled ? 'Model enabled' : 'Model disabled',
          description: saved.enabled
            ? `${saved.modelId} is listed again for keys whose tier is granted.`
            : `${saved.modelId} is hidden from every key. Its tier grants were kept.`,
          tone: 'success',
        });
        refreshAll();
      } catch (cause) {
        if (isAbortError(cause)) return;
        const failure = toModelError(cause, 'The model could not be updated.');
        setEnabledOverrides((current) => {
          const next = { ...current };
          delete next[row.id];
          return next;
        });
        toast.push({
          title: 'Model not updated',
          description: describeModelFailure(failure),
          tone: 'danger',
        });
      } finally {
        setPendingEnabled((current) => withoutKey(current, row.id));
      }
    },
    [refreshAll, toast],
  );

  const runSync = useCallback(async () => {
    const result = await sync.run(() => syncModels());
    if (!result) return;
    const report = describeSyncResult(result);
    toast.push({ title: report.title, description: report.description, tone: report.tone });
    refreshAll();
  }, [refreshAll, sync, toast]);

  const handleCreated = useCallback(
    (created: ModelPublic) => {
      setCreateOpen(false);
      refreshAll();
      toast.push({
        title: 'Model added',
        description: `${created.modelId} starts open for basic, standard and premium.`,
        tone: 'success',
      });
    },
    [refreshAll, toast],
  );

  const catalogFailure =
    catalog.error !== null && !isUnauthorized(catalog.error) ? catalog.error : null;
  const syncFailure = sync.error ? describeModelFailure(sync.error) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-caps">Models</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Model authorization</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">{MATRIX_DESCRIPTION}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral" mono>
            {rows.length} models
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void runSync();
            }}
            loading={sync.pending}
            loadingLabel="Syncing"
            leftIcon={<Download size={13} aria-hidden="true" />}
          >
            Sync from upstream
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              sync.reset();
              setCreateOpen(true);
            }}
            leftIcon={<Plus size={14} aria-hidden="true" />}
          >
            Add model
          </Button>
        </div>
      </div>

      <GrantIndexSummary index={index} loading={grantsIndex.loading} />

      {syncFailure ? (
        <div
          role="alert"
          className={
            'rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 ' +
            'text-xs leading-5 text-text'
          }
        >
          {syncFailure}
        </div>
      ) : null}

      <Card flush className="overflow-hidden">
        <div
          className={
            'flex flex-wrap items-center justify-between gap-2 border-b border-border p-4'
          }
        >
          <CardTitle eyebrow="Grant matrix" description="Rows are models, columns are tiers.">
            Model catalog
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={refreshAll}
            loading={catalog.fetching}
            loadingLabel="Refreshing"
            leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          >
            Refresh
          </Button>
        </div>

        {catalog.loading ? (
          <LoadingBlock label="Loading the model catalog" />
        ) : catalogFailure ? (
          <div className="p-4">
            <ErrorState
              title="The model catalog is unavailable"
              message={describeModelFailure(catalogFailure)}
              action={
                <Button size="sm" variant="secondary" onClick={refreshAll}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <ModelMatrixTable
            rows={rows}
            pendingCells={pendingCells}
            pendingEnabled={pendingEnabled}
            onToggleGrant={(row, tier, allowed) => {
              void toggleGrant(row, tier, allowed);
            }}
            onToggleEnabled={(row, enabled) => {
              void toggleEnabled(row, enabled);
            }}
            onAddModel={() => {
              setCreateOpen(true);
            }}
          />
        )}
      </Card>

      <p className="text-[11px] leading-4 text-muted">
        A model with a tier switched off answers <span className="mono text-text">403</span> for
        keys whose owner is on that tier, without contacting the upstream. System-level keys
        (owner <span className="mono text-text">none</span>) and administrators are never
        restricted. Switching a model off keeps its three grants, and an upstream sync only
        refreshes the provider label - it never re-opens a closed tier.
      </p>

      <AddModelDialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
        }}
        onCreated={handleCreated}
      />
    </div>
  );
}

interface GrantIndexSummaryProps {
  index: ModelGrants | null;
  loading: boolean;
}

/**
 * How many models each tier can reach right now.
 *
 * Read from `GET /api/admin/models/grants`, which is the tier-first view of the same
 * tables the matrix writes; showing both directions makes a mistake visible in whichever
 * one the operator happens to be reading.
 */
function GrantIndexSummary({ index, loading }: GrantIndexSummaryProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label-caps">Reachable now</span>
      {USER_TIERS.map((tier) => (
        <Badge key={tier} tone="neutral">
          {TIER_COLUMN_LABELS[tier]}:{' '}
          <span className="mono">{loading || !index ? '—' : String(index[tier].length)}</span>
        </Badge>
      ))}
      <span className="text-[11px] leading-4 text-muted">
        Granted models per tier, including entries that are currently disabled.
      </span>
    </div>
  );
}
