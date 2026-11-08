'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { describeApiFailure, isScopeChanged, listCredentialIds } from '@/components/console/api';
import { NO_FAILED_KEYS, describeScopeChanged } from '@/components/console/credential-copy';
import { canUndoDelete } from '@/components/console/providers/undo-delete';
import type { CredentialFormTarget } from '@/components/console/providers/CredentialFormDialog';
import type { PoolConfirm } from '@/components/console/providers/PoolDialogs';
import { wouldEmptyPool } from '@/components/console/providers/pool-selection';
import {
  bulkScopeOf,
  useCredentialActions,
  type CredentialActions,
} from '@/components/console/providers/use-credential-actions';
import {
  useCredentialPool,
  type CredentialPool,
} from '@/components/console/providers/use-credential-pool';
import {
  useCredentialTestQueue,
  type CredentialTestQueueControls,
} from '@/components/console/providers/use-credential-test-queue';
import { useTestRunner, type TestRunner } from '@/components/console/providers/use-test-runner';
import type {
  CredentialBulkScope,
  CredentialFilter,
  CredentialIdScope,
  CredentialPublic,
} from '@/components/console/types';

/** Relative times ("3 min ago", "resumes in 2m") are refreshed at this cadence. */
const CLOCK_TICK_MS = 30_000;

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

interface DialogState {
  detailId: string | null;
  formTarget: CredentialFormTarget;
  openCreate: () => void;
  openEdit: (credential: CredentialPublic) => void;
  closeForm: () => void;
  importOpen: boolean;
  openImport: () => void;
  closeImport: () => void;
  openDetails: (credential: CredentialPublic) => void;
  closeDetails: () => void;
  expiryOpen: boolean;
  openExpiry: () => void;
  closeExpiry: () => void;
  confirm: PoolConfirm | null;
  setConfirm: (confirm: PoolConfirm) => void;
  closeConfirm: () => void;
}

/** Which dialog is open: the add / edit form, the importer, or a confirmation. */
function useDialogState(): DialogState {
  const [formTarget, setFormTarget] = useState<CredentialFormTarget>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [expiryOpen, setExpiryOpen] = useState(false);
  const [confirm, setConfirmState] = useState<PoolConfirm | null>(null);
  return {
    detailId,
    openDetails: useCallback((credential: CredentialPublic) => {
      setDetailId(credential.id);
    }, []),
    closeDetails: useCallback(() => {
      setDetailId(null);
    }, []),
    expiryOpen,
    openExpiry: useCallback(() => {
      setExpiryOpen(true);
    }, []),
    closeExpiry: useCallback(() => {
      setExpiryOpen(false);
    }, []),
    formTarget,
    openCreate: useCallback(() => {
      setFormTarget('create');
    }, []),
    openEdit: useCallback((credential: CredentialPublic) => {
      setFormTarget(credential);
    }, []),
    closeForm: useCallback(() => {
      setFormTarget(null);
    }, []),
    importOpen,
    openImport: useCallback(() => {
      setImportOpen(true);
    }, []),
    closeImport: useCallback(() => {
      setImportOpen(false);
    }, []),
    confirm,
    setConfirm: setConfirmState,
    closeConfirm: useCallback(() => {
      setConfirmState(null);
    }, []),
  };
}

interface BulkRequests {
  requestDelete: (credential: CredentialPublic) => void;
  requestBulkDelete: () => void;
  requestBulkDisable: () => void;
  /**
   * One-click cleanup of the keys whose tests failed.
   *
   * `failed-run` is the banner, right after a test run: those are the ids the run actually
   * judged, so the scope is explicit. `failed-filter` is the toolbar while the list shows
   * `Failed tests`: it walks `/ids` so it covers rows that were never loaded, and hands the
   * gateway the filter together with the count it confirmed (`409` if that moved).
   */
  requestDeleteFailed: (source: 'failed-run' | 'failed-filter') => Promise<void>;
  /** N of the banner's button: only the keys the run really judged failed. */
  deletableFailedCount: number;
  selectingAll: boolean;
  selectAllMatching: () => Promise<void>;
}

/**
 * What a failed-key cleanup acts on.
 *
 * The filter (with the count the operator confirms) covers the keys that were never
 * loaded; a truncated walk is not "everything", so it falls back to the ids it got.
 * `null` means there is nothing to delete, and the caller must not send a request.
 */
export function failedDeleteTarget(
  walk: CredentialIdScope,
  filter: CredentialFilter,
): { ids: readonly string[]; scope: CredentialBulkScope | null } | null {
  if (walk.total === 0) return null;
  if (walk.truncated) return { ids: walk.ids, scope: null };
  return { ids: walk.ids, scope: { filter, expectedTotal: walk.total } };
}

/** What the row and selection-bar buttons ask for, before any dialog or request. */
function useBulkRequests(
  providerId: string,
  pool: CredentialPool,
  queue: CredentialTestQueueControls,
  actions: CredentialActions,
  dialogs: DialogState,
): BulkRequests {
  const toast = useToast();
  const [selectingAll, setSelectingAll] = useState(false);
  const { selected, selectMatching, matchScope, filters } = pool;
  const { summary, items } = pool.state;
  const { setConfirm } = dialogs;
  const { reset: resetMutation } = actions.mutation;
  const { runBulk, deleteKeys } = actions;
  const runSummary = queue.view.summary;
  const deletableFailedCount = runSummary?.decisiveFailedIds.length ?? 0;

  /**
   * A delete is sent at once, so this only decides whether it needs a dialog.
   *
   * One to nineteen keys of the current view go straight through: the request lands
   * immediately and the toast offers Undo. Twenty or more, a whole filter, or a delete that
   * would leave the provider without an enabled key asks first - the typed phrase is only
   * demanded when there is no Undo to fall back on.
   */
  const requestDeleteOf = useCallback(
    (ids: readonly string[], label: string | null) => {
      const filterWide = matchScope !== null;
      const scope: CredentialBulkScope | null = filterWide
        ? bulkScopeOf(matchScope, selected.size)
        : null;
      if (canUndoDelete(ids.length, filterWide) && !wouldEmptyPool(summary.enabled, items, ids)) {
        void deleteKeys(ids, scope);
        return;
      }
      resetMutation();
      setConfirm({
        kind: 'delete',
        ids,
        label,
        source: ids.length === 1 ? 'row' : 'selection',
        filterWide,
        scope,
        breakdown: null,
        untested: 0,
      });
    },
    [
      items,
      matchScope,
      selected.size,
      summary.enabled,
      deleteKeys,
      resetMutation,
      setConfirm,
    ],
  );

  const requestDelete = useCallback(
    (credential: CredentialPublic) => {
      requestDeleteOf([credential.id], credential.label);
    },
    [requestDeleteOf],
  );

  const requestBulkDelete = useCallback(() => {
    requestDeleteOf([...selected], null);
  }, [requestDeleteOf, selected]);

  /** The banner's `Delete failed (N)`: the ids the finished run really judged failed. */
  const requestRunFailures = useCallback((): boolean => {
    const ids = runSummary?.decisiveFailedIds ?? [];
    if (runSummary === null || ids.length === 0) {
      toast.push({ title: NO_FAILED_KEYS, tone: 'info' });
      return false;
    }
    resetMutation();
    setConfirm({
      kind: 'delete',
      ids,
      label: null,
      source: 'failed-run',
      filterWide: false,
      scope: null,
      breakdown: null,
      // The failures without a verdict are our own request failing, not the key: leave them.
      untested: runSummary.failedIds.length - ids.length,
    });
    return true;
  }, [runSummary, resetMutation, setConfirm, toast]);

  /** The toolbar's `Delete failed (N)`: one id walk over the whole pool, not just the page. */
  const requestFilterFailures = useCallback(async (): Promise<boolean> => {
    const filter: CredentialFilter = { search: filters.search, status: 'failed' };
    try {
      const walk = await listCredentialIds(providerId, filter);
      const target = failedDeleteTarget(walk, filter);
      if (target === null) {
        toast.push({ title: NO_FAILED_KEYS, tone: 'info' });
        return false;
      }
      const filterWide = target.scope !== null;
      resetMutation();
      setConfirm({
        kind: 'delete',
        ids: target.ids,
        label: null,
        source: 'failed-filter',
        filterWide,
        scope: target.scope,
        breakdown: walk.breakdown ?? null,
        untested: 0,
      });
      return true;
    } catch (error) {
      toast.push({
        title: 'Could not read the failed keys',
        description: describeApiFailure(error),
        tone: 'danger',
      });
      return false;
    }
  }, [providerId, filters.search, resetMutation, setConfirm, toast]);

  const requestDeleteFailed = useCallback(
    async (source: 'failed-run' | 'failed-filter') => {
      if (source === 'failed-run') {
        requestRunFailures();
        return;
      }
      await requestFilterFailures();
    },
    [requestRunFailures, requestFilterFailures],
  );

  const requestBulkDisable = useCallback(() => {
    const ids = [...selected];
    if (wouldEmptyPool(summary.enabled, items, ids)) setConfirm({ kind: 'disable', ids });
    else void runBulk('disable', ids);
  }, [items, runBulk, selected, setConfirm, summary.enabled]);

  const selectAllMatching = useCallback(async () => {
    setSelectingAll(true);
    try {
      await selectMatching();
    } catch (error) {
      toast.push({
        title: 'Could not select every match',
        description: isScopeChanged(error)
          ? describeScopeChanged((error as { actual: number | null }).actual)
          : describeApiFailure(error),
        tone: 'danger',
      });
    } finally {
      setSelectingAll(false);
    }
  }, [selectMatching, toast]);

  return {
    requestDelete,
    requestBulkDelete,
    requestBulkDisable,
    requestDeleteFailed,
    deletableFailedCount,
    selectingAll,
    selectAllMatching,
  };
}

export interface PoolController
  extends Omit<DialogState, 'setConfirm' | 'detailId'>,
    BulkRequests {
  /** The key whose details drawer is open (the live row, so it follows patches). */
  detail: CredentialPublic | null;
  providerId: string;
  pool: CredentialPool;
  queue: CredentialTestQueueControls;
  actions: CredentialActions;
  runner: TestRunner;
  now: number;
}

/**
 * Composes the workbench's four hooks (list, test queue, writes, test entry points) with
 * the open/closed state of its dialogs and the bulk-action glue between them, so the
 * components below only read one object.
 */
export function usePoolController(providerId: string): PoolController {
  const pool = useCredentialPool(providerId);
  const queue = useCredentialTestQueue(providerId, pool.patch);
  const actions = useCredentialActions(providerId, pool);
  const runner = useTestRunner(pool, queue);
  const now = useNow(CLOCK_TICK_MS);
  const dialogs = useDialogState();
  const requests = useBulkRequests(providerId, pool, queue, actions, dialogs);
  const { setConfirm: _setConfirm, detailId, ...visibleDialogs } = dialogs;
  const detail = useMemo(
    () => pool.state.items.find((item) => item.id === detailId) ?? null,
    [pool.state.items, detailId],
  );
  return { providerId, pool, queue, actions, runner, now, detail, ...visibleDialogs, ...requests };
}
