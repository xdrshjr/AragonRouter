'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { describeApiFailure } from '@/components/console/api';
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
  formTarget: CredentialFormTarget;
  openCreate: () => void;
  openEdit: (credential: CredentialPublic) => void;
  closeForm: () => void;
  importOpen: boolean;
  openImport: () => void;
  closeImport: () => void;
  confirm: PoolConfirm | null;
  setConfirm: (confirm: PoolConfirm) => void;
  closeConfirm: () => void;
}

/** Which dialog is open: the add / edit form, the importer, or a confirmation. */
function useDialogState(): DialogState {
  const [formTarget, setFormTarget] = useState<CredentialFormTarget>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [confirm, setConfirmState] = useState<PoolConfirm | null>(null);
  return {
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
  selectingAll: number | null;
  selectAllMatching: () => Promise<void>;
}

/** What the row and selection-bar buttons ask for, before any dialog or request. */
function useBulkRequests(
  pool: CredentialPool,
  actions: CredentialActions,
  dialogs: DialogState,
): BulkRequests {
  const toast = useToast();
  const [selectingAll, setSelectingAll] = useState<number | null>(null);
  const { selected, collectView, selectIds } = pool;
  const { summary, items } = pool.state;
  const { setConfirm } = dialogs;
  const { reset: resetMutation } = actions.mutation;
  const { runBulk } = actions;

  const requestDelete = useCallback(
    (credential: CredentialPublic) => {
      resetMutation();
      setConfirm({ kind: 'delete', ids: [credential.id], label: credential.label });
    },
    [resetMutation, setConfirm],
  );

  const requestBulkDelete = useCallback(() => {
    resetMutation();
    setConfirm({ kind: 'delete', ids: [...selected], label: null });
  }, [resetMutation, selected, setConfirm]);

  const requestBulkDisable = useCallback(() => {
    const ids = [...selected];
    if (wouldEmptyPool(summary.enabled, items, ids)) setConfirm({ kind: 'disable', ids });
    else void runBulk('disable', ids);
  }, [items, runBulk, selected, setConfirm, summary.enabled]);

  const selectAllMatching = useCallback(async () => {
    setSelectingAll(0);
    try {
      const keys = await collectView(setSelectingAll);
      if (keys !== null) selectIds(keys.map((key) => key.id));
    } catch (error) {
      toast.push({
        title: 'Could not select every match',
        description: describeApiFailure(error),
        tone: 'danger',
      });
    } finally {
      setSelectingAll(null);
    }
  }, [collectView, selectIds, toast]);

  return { requestDelete, requestBulkDelete, requestBulkDisable, selectingAll, selectAllMatching };
}

export interface PoolController extends Omit<DialogState, 'setConfirm'>, BulkRequests {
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
  const { setConfirm: _setConfirm, ...visibleDialogs } = dialogs;
  return { providerId, pool, queue, actions, runner, now, ...visibleDialogs, ...requests };
}
