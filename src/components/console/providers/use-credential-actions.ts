'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useAsyncAction } from '@/components/console/use-admin-query';
import {
  ApiError,
  bulkCredentials,
  deleteCredential,
  describeApiFailure,
  isAbortError,
  isScopeChanged,
  updateCredential,
} from '@/components/console/api';
import {
  UNDO_LABEL,
  describeBulkDone,
  describeDeferredDelete,
  describeScopeChanged,
} from '@/components/console/credential-copy';
import { withEnabled } from '@/components/console/credential-view';
import {
  createDeferredDeleter,
  type DeferredDeleter,
} from '@/components/console/providers/deferred-delete';
import type { CredentialPool } from '@/components/console/providers/use-credential-pool';
import {
  BULK_IDS_MAX,
  UNDO_DELETE_MS,
  type CredentialBulkAction,
  type CredentialBulkScope,
  type CredentialFilter,
  type CredentialPublic,
} from '@/components/console/types';

type NonDestructiveBulk = Exclude<CredentialBulkAction, 'delete'>;

export interface CredentialActions {
  /** Keys with a switch change in flight; their switch shows the pending thumb. */
  pendingIds: ReadonlySet<string>;
  /** State of the delete request a confirm dialog is waiting on. */
  mutation: ReturnType<typeof useAsyncAction>;
  toggleEnabled: (credential: CredentialPublic, enabled: boolean) => Promise<void>;
  makePrimary: (credential: CredentialPublic) => Promise<void>;
  /**
   * Delete now (no Undo): used for 20+ keys and for a whole filter, after a typed
   * confirmation. Resolves `true` once the keys are gone, `false` when the request failed.
   */
  deleteKeys: (ids: readonly string[]) => Promise<boolean>;
  /** Hide 1-19 loaded keys and delete them after 8 s unless Undo is pressed. */
  deferDelete: (credentials: readonly CredentialPublic[]) => void;
  runBulk: (
    action: NonDestructiveBulk,
    ids: readonly string[],
    expiresAt?: string,
  ) => Promise<void>;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

/** Run a bulk action over as many requests as the 500-id limit needs; sum what changed. */
async function bulkInChunks(
  providerId: string,
  action: CredentialBulkAction,
  ids: readonly string[],
  expiresAt?: string,
): Promise<number> {
  let affected = 0;
  for (const group of chunk(ids, BULK_IDS_MAX)) {
    affected += (await bulkCredentials(providerId, action, group, { expiresAt })).affected;
  }
  return affected;
}

/**
 * Act on `ids`, or - when the selection is a whole filter's worth - on the filter itself
 * with the count the operator saw. The gateway refuses a filter whose count moved, which
 * is turned into an error that says so.
 */
export async function applyBulk(
  providerId: string,
  action: CredentialBulkAction,
  target: { ids: readonly string[]; scope: CredentialBulkScope | null },
  expiresAt?: string,
): Promise<number> {
  if (target.scope === null) return bulkInChunks(providerId, action, target.ids, expiresAt);
  try {
    return (await bulkCredentials(providerId, action, target.scope, { expiresAt })).affected;
  } catch (error) {
    if (isScopeChanged(error)) {
      throw new ApiError(describeScopeChanged((error as ApiError).actual), 409, 'http');
    }
    throw error;
  }
}

function withPending(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return new Set(set).add(id);
}

function withoutPending(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

function failureToast(title: string, error: unknown) {
  return { title, description: describeApiFailure(error), tone: 'danger' } as const;
}

/**
 * The scope a bulk request should use: the filter (with the count the operator saw) while
 * the selection is still exactly that filter's matches, otherwise `null` for the plain ids.
 */
export function bulkScopeOf(
  matchScope: { filter: CredentialFilter; total: number } | null,
  selectedCount: number,
): CredentialBulkScope | null {
  if (matchScope === null || matchScope.total !== selectedCount) return null;
  return { filter: matchScope.filter, expectedTotal: matchScope.total };
}

function scopeOf(pool: CredentialPool): CredentialBulkScope | null {
  return bulkScopeOf(pool.matchScope, pool.selected.size);
}

/** Optimistic enable switch: flips at once, confirms with the server's row, or rolls back. */
function useEnableToggle(providerId: string, pool: CredentialPool) {
  const toast = useToast();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const { patch, refreshSummary } = pool;

  const toggleEnabled = useCallback(
    async (credential: CredentialPublic, enabled: boolean) => {
      setPendingIds((current) => withPending(current, credential.id));
      patch([withEnabled(credential, enabled, Date.now())]);
      try {
        patch([await updateCredential(providerId, credential.id, { enabled })]);
        void refreshSummary();
      } catch (error) {
        patch([credential]);
        if (!isAbortError(error)) toast.push(failureToast('Key not updated', error));
      } finally {
        setPendingIds((current) => withoutPending(current, credential.id));
      }
    },
    [providerId, patch, refreshSummary, toast],
  );
  return { pendingIds, toggleEnabled };
}

/** "Make primary" reorders the pool on the server, so the list is simply re-read. */
function useMakePrimary(providerId: string, reload: () => void) {
  const toast = useToast();
  return useCallback(
    async (credential: CredentialPublic) => {
      try {
        await updateCredential(providerId, credential.id, { makePrimary: true });
        toast.push({
          title: 'Key moved to the front',
          description: credential.label,
          tone: 'success',
        });
        reload();
      } catch (error) {
        toast.push(failureToast('Key not updated', error));
      }
    },
    [providerId, reload, toast],
  );
}

/**
 * Deferred delete with Undo (1-19 keys). The rows leave the table at once; the request is
 * sent when the 8 s window ends, or immediately - with `keepalive` - if the component
 * unmounts or the page is being unloaded. Merely hiding the tab does nothing: that is not
 * giving up the Undo.
 */
function useDeferredDelete(providerId: string, pool: CredentialPool) {
  const toast = useToast();
  const held = useRef(new Map<string, CredentialPublic>());
  const latest = useRef({ providerId, pool, toast });
  latest.current = { providerId, pool, toast };
  const deleter = useRef<DeferredDeleter | null>(null);

  if (deleter.current === null) {
    deleter.current = createDeferredDeleter({
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
      commit: async (ids, options) => {
        const [only] = ids;
        const id = latest.current.providerId;
        if (ids.length === 1 && only !== undefined) {
          await deleteCredential(id, only, { keepalive: options.keepalive });
        } else {
          await bulkCredentials(id, 'delete', ids, { keepalive: options.keepalive });
        }
      },
      onSettled: (ids, error) => {
        const rows = ids.flatMap((id) => held.current.get(id) ?? []);
        ids.forEach((id) => held.current.delete(id));
        const { pool: current, toast: notify } = latest.current;
        if (error === null) {
          void current.refreshSummary();
          return;
        }
        current.restore(rows);
        notify.push(failureToast('Delete failed - the keys are back', error));
      },
    });
  }

  useEffect(() => {
    const flush = (): void => {
      deleter.current?.flushAll({ keepalive: true });
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  return useCallback((credentials: readonly CredentialPublic[]) => {
    const current = deleter.current;
    if (current === null || credentials.length === 0) return;
    credentials.forEach((credential) => held.current.set(credential.id, credential));
    const ids = credentials.map((credential) => credential.id);
    latest.current.pool.removeAndDeselect(new Set(ids));
    const batch = current.schedule(ids);
    latest.current.toast.push({
      title: describeDeferredDelete(ids.length, UNDO_DELETE_MS / 1000),
      tone: 'info',
      durationMs: UNDO_DELETE_MS,
      action: {
        label: UNDO_LABEL,
        onAction: () => {
          const back = current.undo(batch);
          if (back === null) return;
          const rows = back.flatMap((id) => held.current.get(id) ?? []);
          back.forEach((id) => held.current.delete(id));
          latest.current.pool.restore(rows);
        },
      },
    });
  }, []);
}

/** Delete now (confirmed by typing) and the other bulk actions (reported by toast). */
function useRemovals(providerId: string, pool: CredentialPool) {
  const toast = useToast();
  const mutation = useAsyncAction();
  const { run: runMutation } = mutation;
  const poolRef = useRef(pool);
  poolRef.current = pool;
  const { removeAndDeselect, refreshSummary, clearSelection, reload } = pool;

  const deleteKeys = useCallback(
    async (ids: readonly string[]) => {
      const done = await runMutation(async () => {
        const scope = scopeOf(poolRef.current);
        const affected = await applyBulk(providerId, 'delete', { ids, scope });
        if (scope !== null) reload();
        return affected;
      });
      if (done === null) return false;
      removeAndDeselect(new Set(ids));
      void refreshSummary();
      toast.push({ title: describeBulkDone('delete', done), tone: 'success' });
      return true;
    },
    [providerId, runMutation, removeAndDeselect, refreshSummary, reload, toast],
  );

  const runBulk = useCallback(
    async (action: NonDestructiveBulk, ids: readonly string[], expiresAt?: string) => {
      try {
        const scope = scopeOf(poolRef.current);
        const done = await applyBulk(providerId, action, { ids, scope }, expiresAt);
        clearSelection();
        reload();
        toast.push({ title: describeBulkDone(action, done), tone: 'success' });
      } catch (error) {
        if (isAbortError(error)) return;
        if (error instanceof ApiError && error.status === 409) {
          clearSelection();
          reload();
        }
        toast.push(failureToast('Bulk action failed', error));
      }
    },
    [providerId, clearSelection, reload, toast],
  );
  return { mutation, deleteKeys, runBulk };
}

/**
 * Every write the key table can make, with the bookkeeping around it: optimistic switch
 * and rollback, local removal of deleted rows, a refreshed counter, and a toast that says
 * what happened. The table itself never calls the API.
 */
export function useCredentialActions(providerId: string, pool: CredentialPool): CredentialActions {
  const toggle = useEnableToggle(providerId, pool);
  const makePrimary = useMakePrimary(providerId, pool.reload);
  const removals = useRemovals(providerId, pool);
  const deferDelete = useDeferredDelete(providerId, pool);
  return { ...toggle, makePrimary, ...removals, deferDelete };
}
