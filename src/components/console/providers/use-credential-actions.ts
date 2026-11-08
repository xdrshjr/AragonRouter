'use client';

import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useAsyncAction } from '@/components/console/use-admin-query';
import {
  ApiError,
  bulkCredentials,
  describeApiFailure,
  isAbortError,
  isScopeChanged,
  restoreCredentials,
  updateCredential,
} from '@/components/console/api';
import {
  NOTHING_DELETED_TITLE,
  UNDO_FAILED_TITLE,
  UNDO_LABEL,
  countKeys,
  describeBulkDone,
  describeDeletedWithUndo,
  describeMissing,
  describeNothingDeleted,
  describeRestored,
  describeRestoreFailure,
  describeScopeChanged,
} from '@/components/console/credential-copy';
import { withEnabled } from '@/components/console/credential-view';
import {
  createUndoOffers,
  type UndoOffer,
  type UndoOffers,
} from '@/components/console/providers/undo-delete';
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

/** What one delete did; the only shape a caller of {@link CredentialActions.deleteKeys} sees. */
export interface DeleteOutcome {
  ok: boolean;
  affected: number;
  missing: readonly string[];
  /** The recycle-bin batch, or `null` when nothing was deleted or several requests ran. */
  batchId: string | null;
}

export interface CredentialActions {
  /** Keys with a switch change in flight; their switch shows the pending thumb. */
  pendingIds: ReadonlySet<string>;
  /** State of the delete request a confirm dialog is waiting on. */
  mutation: ReturnType<typeof useAsyncAction>;
  /**
   * Writes the gateway refused, by key id, with the sentence to show. Rendered on the row
   * (`Not saved`) and not just in a toast, because a toast is gone in four seconds.
   */
  writeErrors: ReadonlyMap<string, string>;
  toggleEnabled: (credential: CredentialPublic, enabled: boolean) => Promise<void>;
  makePrimary: (credential: CredentialPublic) => Promise<void>;
  /**
   * Delete now - no optimism, no delay. The scope is the caller's decision: `null` acts on
   * `ids` alone, otherwise the gateway re-resolves the filter and refuses if its match count
   * moved (409, nothing changed).
   */
  deleteKeys: (
    ids: readonly string[],
    scope: CredentialBulkScope | null,
  ) => Promise<DeleteOutcome>;
  runBulk: (
    action: NonDestructiveBulk,
    ids: readonly string[],
    expiresAt?: string,
  ) => Promise<void>;
}

const FAILED_DELETE: DeleteOutcome = { ok: false, affected: 0, missing: [], batchId: null };

function chunk<T>(items: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

/** What a bulk request changed, plus the batch an undo addresses. */
export interface BulkOutcome {
  affected: number;
  missing: string[];
  batchId: string | null;
}

async function bulkInChunks(
  providerId: string,
  action: CredentialBulkAction,
  ids: readonly string[],
  expiresAt?: string,
): Promise<BulkOutcome> {
  const groups = chunk(ids, BULK_IDS_MAX);
  let affected = 0;
  const missing: string[] = [];
  let batchId: string | null = null;
  for (const group of groups) {
    const result = await bulkCredentials(providerId, action, group, { expiresAt });
    affected += result.affected;
    missing.push(...result.missing);
    batchId = result.batchId;
  }
  // Several requests mean several batches: an undo then names the ids instead.
  return { affected, missing, batchId: groups.length === 1 ? batchId : null };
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
): Promise<BulkOutcome> {
  if (target.scope === null) return bulkInChunks(providerId, action, target.ids, expiresAt);
  try {
    const result = await bulkCredentials(providerId, action, target.scope, { expiresAt });
    return { affected: result.affected, missing: result.missing, batchId: result.batchId };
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

function withoutError(set: ReadonlyMap<string, string>, id: string): ReadonlyMap<string, string> {
  const next = new Map(set);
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
  const [writeErrors, setWriteErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const { patch, refreshSummary, reload, noteWrite } = pool;

  const toggleEnabled = useCallback(
    async (credential: CredentialPublic, enabled: boolean) => {
      setPendingIds((current) => withPending(current, credential.id));
      patch([withEnabled(credential, enabled, Date.now())]);
      try {
        patch([await updateCredential(providerId, credential.id, { enabled })]);
        setWriteErrors((current) => withoutError(current, credential.id));
        noteWrite();
        void refreshSummary();
      } catch (error) {
        patch([credential]);
        if (!isAbortError(error)) {
          setWriteErrors((current) =>
            new Map(current).set(credential.id, describeApiFailure(error)),
          );
          toast.push(failureToast('Key not updated', error));
          // The row now says "Not saved", but the value it falls back to is the snapshot
          // from before the click: another write may have landed since, so ask the server.
          reload();
        }
      } finally {
        setPendingIds((current) => withoutPending(current, credential.id));
      }
    },
    [providerId, patch, refreshSummary, reload, noteWrite, toast],
  );
  return { pendingIds, writeErrors, toggleEnabled };
}

/** "Make primary" reorders the pool on the server, so the list is simply re-read. */
function useMakePrimary(providerId: string, pool: CredentialPool) {
  const toast = useToast();
  const { reload, noteWrite } = pool;
  return useCallback(
    async (credential: CredentialPublic) => {
      try {
        await updateCredential(providerId, credential.id, { makePrimary: true });
        noteWrite();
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
    [providerId, reload, noteWrite, toast],
  );
}

/**
 * The rows of `ids` the table is showing right now.
 *
 * Taken *before* the delete takes them off the table: once they left `state.items` there
 * is no local copy left, and an undo would have to wait for the reload to show anything.
 */
function loadedRows(pool: CredentialPool, ids: readonly string[]): CredentialPublic[] {
  const byId = new Map(pool.state.items.map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

interface UndoContext {
  providerId: string;
  pool: CredentialPool;
  offers: UndoOffers;
  toast: ReturnType<typeof useToast>;
  /** The rows the delete took off the table, so an undo can put them straight back. */
  rows: readonly CredentialPublic[];
}

/** The toast's Undo button: one restore request, then the list is read back. */
function useUndoDelete() {
  const latest = useRef<UndoContext | null>(null);
  const run = useCallback(async (offer: UndoOffer): Promise<void> => {
    const held = latest.current;
    if (held === null) return;
    try {
      const scope = offer.batchId === null ? { ids: offer.ids } : { batchId: offer.batchId };
      const report = await restoreCredentials(held.providerId, scope);
      if (report.restored > 0) {
        // Only the rows that really came back: putting one back that the server refused
        // would fork the screen from the gateway again.
        const failedIds = new Set(report.failed.map((entry) => entry.id));
        const back = held.rows.filter((row) => !failedIds.has(row.id));
        if (back.length > 0) held.pool.restore(back);
        held.toast.push({ title: describeRestored(report.restored), tone: 'success' });
      }
      if (report.failed.length > 0) {
        const [first] = report.failed;
        const more =
          report.failed.length > 1 ? ` (and ${countKeys(report.failed.length - 1)})` : '';
        held.toast.push({
          title: UNDO_FAILED_TITLE,
          description: `${first ? describeRestoreFailure(first.reason) : ''}${more}`.trim(),
          tone: 'danger',
        });
      }
      // The server is the truth: a restored row must not be trusted to the local guess.
      held.pool.reload();
    } catch (error) {
      held.toast.push(failureToast(UNDO_FAILED_TITLE, error));
    } finally {
      held.offers.close(offer.token);
    }
  }, []);
  return { latest, run };
}

/** Delete now, report what happened, and offer the undo the recycle bin makes possible. */
function useRemovals(
  providerId: string,
  pool: CredentialPool,
  undo: ReturnType<typeof useUndoDelete>,
) {
  const toast = useToast();
  const mutation = useAsyncAction();
  const { run: runMutation } = mutation;
  const poolRef = useRef(pool);
  poolRef.current = pool;
  const offers = useRef<UndoOffers | null>(null);
  const { removeAndDeselect, refreshSummary, clearSelection, reload, noteWrite } = pool;

  if (offers.current === null) {
    offers.current = createUndoOffers({
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    });
  }

  /**
   * Say what the delete did, and keep the undo reachable for its window.
   *
   * @param rows the rows the caller is about to take off the table; an undo puts those back
   *   at once instead of waiting for the reload. Empty when the server, not this tab,
   *   decided which rows went.
   */
  const describeDelete = useCallback(
    (outcome: BulkOutcome, ids: readonly string[], rows: readonly CredentialPublic[]) => {
      const registry = offers.current as UndoOffers;
      const offer = registry.open(ids, outcome.batchId);
      undo.latest.current = {
        providerId,
        pool: poolRef.current,
        offers: registry,
        toast,
        rows,
      };
      toast.push({
        title: describeDeletedWithUndo(outcome.affected),
        description:
          outcome.missing.length > 0 ? describeMissing(outcome.missing.length) : undefined,
        tone: 'success',
        durationMs: UNDO_DELETE_MS,
        action: {
          label: UNDO_LABEL,
          onAction: () => {
            const taken = offers.current?.take(offer.token) ?? null;
            if (taken !== null) void undo.run(taken);
          },
        },
      });
    },
    [providerId, toast, undo],
  );

  const deleteKeys = useCallback(
    async (ids: readonly string[], scope: CredentialBulkScope | null): Promise<DeleteOutcome> => {
      const target = [...new Set(ids)];
      if (target.length === 0) return { ok: true, affected: 0, missing: [], batchId: null };
      // Snapshot the rows while the table still has them: after the removal there is
      // nothing local left for an undo to put back.
      const loaded = loadedRows(poolRef.current, target);
      let failure: unknown = null;
      const outcome = await runMutation(async () => {
        try {
          return await applyBulk(providerId, 'delete', { ids: target, scope });
        } catch (error) {
          failure = error;
          throw error;
        }
      });
      if (outcome === null) {
        // A filter that moved while the dialog was open changed nothing on the server: the
        // rows on screen are the guess, so pull the truth back and drop the stale selection.
        if (failure instanceof ApiError && failure.status === 409) {
          clearSelection();
          reload();
        }
        return FAILED_DELETE;
      }
      noteWrite();
      void refreshSummary();
      if (outcome.affected === 0) {
        toast.push({
          title: NOTHING_DELETED_TITLE,
          description: describeNothingDeleted(),
          tone: 'warning',
        });
        reload();
        return { ok: true, ...outcome };
      }
      // A filter scope is resolved by the server: when it deleted a different number than
      // we named, only a re-read can say what is left.
      if (scope !== null && outcome.affected !== target.length) {
        reload();
        describeDelete(outcome, target, []);
        return { ok: true, ...outcome };
      }
      removeAndDeselect(new Set(target));
      describeDelete(outcome, target, loaded);
      return { ok: true, ...outcome };
    },
    [
      providerId,
      runMutation,
      removeAndDeselect,
      refreshSummary,
      reload,
      noteWrite,
      clearSelection,
      toast,
      describeDelete,
    ],
  );

  const runBulk = useCallback(
    async (action: NonDestructiveBulk, ids: readonly string[], expiresAt?: string) => {
      try {
        const scope = scopeOf(poolRef.current);
        const done = await applyBulk(providerId, action, { ids, scope }, expiresAt);
        clearSelection();
        reload();
        toast.push({ title: describeBulkDone(action, done.affected), tone: 'success' });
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
 * Every write the key table can make, with the bookkeeping around it: an optimistic switch
 * that is reconciled with the server's row (or marked `Not saved`), an immediate delete
 * whose undo is a server-side restore, and a toast that says what actually happened.
 * The table itself never calls the API.
 */
export function useCredentialActions(providerId: string, pool: CredentialPool): CredentialActions {
  const toggle = useEnableToggle(providerId, pool);
  const makePrimary = useMakePrimary(providerId, pool);
  const undo = useUndoDelete();
  const removals = useRemovals(providerId, pool, undo);
  return { ...toggle, makePrimary, ...removals };
}
