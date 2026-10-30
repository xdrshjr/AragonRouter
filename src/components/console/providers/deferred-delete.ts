import { UNDO_DELETE_MAX, UNDO_DELETE_MS } from '@/components/console/types';

/**
 * Deferred delete with Undo, as plain logic with injectable timers.
 *
 * A delete of 1-19 keys is not sent at once: the rows disappear, a toast offers Undo for
 * 8 s, and only then is the request made. The gateway has no recycle bin (soft delete
 * would touch every query and the unique key index), so the "undo" is simply "not sent
 * yet". Larger deletes are never deferred: they ask for a typed confirmation instead.
 *
 * Flush rules - the safe side of every failure mode:
 *  - the timer fires: send;
 *  - the component unmounts or the page is hidden for good (`pagehide`): send now, with
 *    `keepalive` so the browser finishes it;
 *  - the tab merely goes to the background (`visibilitychange: hidden`): do nothing - that
 *    is not abandoning the Undo, and if the page is killed anyway the worst outcome is
 *    "a key that should have been deleted is still there".
 */

export type TimerHandle = unknown;

export interface DeleteCommitOptions {
  /** The page is going away: the request must outlive it. */
  keepalive: boolean;
}

export interface DeferredDeleteDeps {
  setTimer: (callback: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  /** Send the delete. A rejection is reported through `onSettled`. */
  commit: (ids: readonly string[], options: DeleteCommitOptions) => Promise<void>;
  /** A batch was sent (`error === null`) or failed (its rows should come back). */
  onSettled?: (ids: readonly string[], error: unknown) => void;
  /** The set of ids waiting for their timer changed. */
  onPendingChange?: (pending: ReadonlySet<string>) => void;
  delayMs?: number;
}

export interface DeferredDeleter {
  /** Queue `ids` (callers check {@link canDeferDelete}); returns the batch id for undo. */
  schedule: (ids: readonly string[]) => number;
  /** Cancel a batch that has not been sent. Returns its ids, or `null` if too late. */
  undo: (batchId: number) => readonly string[] | null;
  /** Send every waiting batch now (unmount / `pagehide`). */
  flushAll: (options: DeleteCommitOptions) => void;
  pending: () => ReadonlySet<string>;
}

interface Batch {
  ids: readonly string[];
  timer: TimerHandle;
}

/** Whether a delete of `count` keys may be deferred (otherwise: typed confirmation). */
export function canDeferDelete(count: number, filterWide: boolean): boolean {
  return !filterWide && count >= 1 && count <= UNDO_DELETE_MAX;
}

/** What the confirm dialog must demand for a delete of this size, or `undefined`. */
export function deleteGuardPhrase(count: number, filterWide: boolean): string | undefined {
  return canDeferDelete(count, filterWide) ? undefined : `DELETE ${count}`;
}

export function createDeferredDeleter(deps: DeferredDeleteDeps): DeferredDeleter {
  const batches = new Map<number, Batch>();
  const delay = deps.delayMs ?? UNDO_DELETE_MS;
  let nextId = 1;

  const pending = (): ReadonlySet<string> =>
    new Set([...batches.values()].flatMap((batch) => [...batch.ids]));
  const changed = (): void => deps.onPendingChange?.(pending());

  const send = (batchId: number, options: DeleteCommitOptions): void => {
    const batch = batches.get(batchId);
    if (!batch) return;
    deps.clearTimer(batch.timer);
    batches.delete(batchId);
    changed();
    // A keepalive body is capped at 64 KiB by the browser; one batch is at most 19 ids.
    deps.commit(batch.ids, options).then(
      () => deps.onSettled?.(batch.ids, null),
      (error: unknown) => deps.onSettled?.(batch.ids, error),
    );
  };

  return {
    schedule(ids) {
      const batchId = nextId;
      nextId += 1;
      const timer = deps.setTimer(() => {
        send(batchId, { keepalive: false });
      }, delay);
      batches.set(batchId, { ids: [...ids], timer });
      changed();
      return batchId;
    },
    undo(batchId) {
      const batch = batches.get(batchId);
      if (!batch) return null;
      deps.clearTimer(batch.timer);
      batches.delete(batchId);
      changed();
      return batch.ids;
    },
    flushAll(options) {
      for (const batchId of [...batches.keys()]) send(batchId, options);
    },
    pending,
  };
}
