'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { describeApiFailure, isScopeChanged } from '@/components/console/api';
import { describeScopeChanged } from '@/components/console/credential-copy';
import { canDeferDelete } from '@/components/console/providers/deferred-delete';
import type { CredentialFormTarget } from '@/components/console/providers/CredentialFormDialog';
import type { PoolConfirm } from '@/components/console/providers/PoolDialogs';
import { wouldEmptyPool } from '@/components/console/providers/pool-selection';
import {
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
import type { CredentialPublic } from '@/components/console/types';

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
  selectingAll: boolean;
  selectAllMatching: () => Promise<void>;
}

/** What the row and selection-bar buttons ask for, before any dialog or request. */
function useBulkRequests(
  pool: CredentialPool,
  actions: CredentialActions,
  dialogs: DialogState,
): BulkRequests {
  const toast = useToast();
  const [selectingAll, setSelectingAll] = useState(false);
  const { selected, selectMatching, matchScope } = pool;
  const { summary, items } = pool.state;
  const { setConfirm } = dialogs;
  const { reset: resetMutation } = actions.mutation;
  const { runBulk } = actions;

  const { deferDelete } = actions;
  const loaded = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  /**
   * One to nineteen loaded keys are deleted after an Undo window, with no dialog - unless
   * that would leave the provider without an enabled key, which still asks first. Twenty or
   * more, a whole filter, or keys that are not on screen ask for a typed confirmation.
   */
  const requestDeleteOf = useCallback(
    (ids: readonly string[], label: string | null) => {
      const rows = ids.flatMap((id) => loaded.get(id) ?? []);
      const filterWide = matchScope !== null;
      const deferrable =
        canDeferDelete(ids.length, filterWide) && rows.length === ids.length;
      const empties = wouldEmptyPool(summary.enabled, items, ids);
      if (deferrable && !empties) {
        deferDelete(rows);
        return;
      }
      resetMutation();
      setConfirm({ kind: 'delete', ids, label, filterWide, defer: deferrable });
    },
    [loaded, matchScope, summary.enabled, items, deferDelete, resetMutation, setConfirm],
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

  return { requestDelete, requestBulkDelete, requestBulkDisable, selectingAll, selectAllMatching };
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
  const requests = useBulkRequests(pool, actions, dialogs);
  const { setConfirm: _setConfirm, detailId, ...visibleDialogs } = dialogs;
  const detail = useMemo(
    () => pool.state.items.find((item) => item.id === detailId) ?? null,
    [pool.state.items, detailId],
  );
  return { providerId, pool, queue, actions, runner, now, detail, ...visibleDialogs, ...requests };
}
