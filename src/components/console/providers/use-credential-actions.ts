'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useAsyncAction } from '@/components/console/use-admin-query';
import {
  bulkCredentials,
  deleteCredential,
  describeApiFailure,
  isAbortError,
  updateCredential,
} from '@/components/console/api';
import { describeBulkDone } from '@/components/console/credential-copy';
import { withEnabled } from '@/components/console/credential-view';
import type { CredentialPool } from '@/components/console/providers/use-credential-pool';
import {
  BULK_IDS_MAX,
  type CredentialBulkAction,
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
  /** Resolves `true` once the keys are gone, `false` when the request failed. */
  deleteKeys: (ids: readonly string[]) => Promise<boolean>;
  runBulk: (action: NonDestructiveBulk, ids: readonly string[]) => Promise<void>;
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
): Promise<number> {
  let affected = 0;
  for (const group of chunk(ids, BULK_IDS_MAX)) {
    affected += (await bulkCredentials(providerId, action, group)).affected;
  }
  return affected;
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

/** Delete (confirmed in a dialog) and the other bulk actions (reported by toast). */
function useRemovals(providerId: string, pool: CredentialPool) {
  const toast = useToast();
  const mutation = useAsyncAction();
  const { run: runMutation } = mutation;
  const { removeAndDeselect, refreshSummary, clearSelection, reload } = pool;

  const deleteKeys = useCallback(
    async (ids: readonly string[]) => {
      const done = await runMutation(async () => {
        const [only] = ids;
        if (ids.length === 1 && only !== undefined) {
          await deleteCredential(providerId, only);
          return 1;
        }
        return bulkInChunks(providerId, 'delete', ids);
      });
      if (done === null) return false;
      removeAndDeselect(new Set(ids));
      void refreshSummary();
      toast.push({ title: describeBulkDone('delete', done), tone: 'success' });
      return true;
    },
    [providerId, runMutation, removeAndDeselect, refreshSummary, toast],
  );

  const runBulk = useCallback(
    async (action: NonDestructiveBulk, ids: readonly string[]) => {
      try {
        const done = await bulkInChunks(providerId, action, ids);
        clearSelection();
        reload();
        toast.push({ title: describeBulkDone(action, done), tone: 'success' });
      } catch (error) {
        if (!isAbortError(error)) toast.push(failureToast('Bulk action failed', error));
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
  return { ...toggle, makePrimary, ...removals };
}
