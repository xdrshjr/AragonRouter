import { describe, expect, it, vi } from 'vitest';
import {
  canDeferDelete,
  createDeferredDeleter,
  deleteGuardPhrase,
  type DeleteCommitOptions,
  type DeferredDeleteDeps,
} from '@/components/console/providers/deferred-delete';
import { UNDO_DELETE_MAX, UNDO_DELETE_MS } from '@/components/console/types';

/** A manual clock: timers fire only when the test advances time. */
function harness(commitImpl?: DeferredDeleteDeps['commit']) {
  let now = 0;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const commit = vi.fn<(ids: readonly string[], options: DeleteCommitOptions) => Promise<void>>(
    commitImpl ?? (() => Promise.resolve()),
  );
  const onSettled = vi.fn();
  const pendingStates: string[][] = [];
  const deleter = createDeferredDeleter({
    setTimer: (run, ms) => {
      const handle = nextHandle;
      nextHandle += 1;
      timers.set(handle, { at: now + ms, run });
      return handle;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
    commit,
    onSettled,
    onPendingChange: (pending) => pendingStates.push([...pending].sort()),
  });
  const advance = (ms: number): void => {
    now += ms;
    for (const [handle, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(handle);
        timer.run();
      }
    }
  };
  return { deleter, commit, onSettled, advance, pendingStates, timers };
}

describe('deferred delete with Undo (AC2-13)', () => {
  it('sends no request when Undo is pressed within the window', () => {
    const { deleter, commit, advance } = harness();
    const batch = deleter.schedule(['a', 'b', 'c']);
    advance(UNDO_DELETE_MS - 1);
    expect(deleter.undo(batch)).toEqual(['a', 'b', 'c']);
    advance(UNDO_DELETE_MS * 2);
    expect(commit).not.toHaveBeenCalled();
    expect(deleter.pending().size).toBe(0);
  });

  it('sends exactly one request when the window runs out', async () => {
    const { deleter, commit, onSettled, advance } = harness();
    deleter.schedule(['a', 'b', 'c']);
    advance(UNDO_DELETE_MS);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(['a', 'b', 'c'], { keepalive: false });
    advance(UNDO_DELETE_MS);
    expect(commit).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(onSettled).toHaveBeenCalledWith(['a', 'b', 'c'], null);
  });

  it('refuses a late Undo: the delete has already been sent', () => {
    const { deleter, advance } = harness();
    const batch = deleter.schedule(['a']);
    advance(UNDO_DELETE_MS);
    expect(deleter.undo(batch)).toBeNull();
  });

  it('flushes every waiting batch once, with keepalive, on unmount or pagehide', () => {
    const { deleter, commit, advance } = harness();
    deleter.schedule(['a']);
    deleter.schedule(['b', 'c']);
    deleter.flushAll({ keepalive: true });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls.map((call) => call[1])).toEqual([
      { keepalive: true },
      { keepalive: true },
    ]);
    advance(UNDO_DELETE_MS * 2);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('keeps several batches independent: one timer never flushes another', () => {
    const { deleter, commit, advance } = harness();
    deleter.schedule(['a']);
    advance(5000);
    const second = deleter.schedule(['b']);
    advance(3000);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenLastCalledWith(['a'], { keepalive: false });
    expect(deleter.undo(second)).toEqual(['b']);
  });

  it('has no visibility hook: hiding the tab is not a reason to send', () => {
    // The scheduler exposes flushAll only; wiring `visibilitychange` to it would be the
    // bug, so the hook (use-credential-actions) must not. Documented by the public API.
    const { deleter } = harness();
    expect(Object.keys(deleter).sort()).toEqual(['flushAll', 'pending', 'schedule', 'undo']);
  });

  it('reports a failed delete so the rows can come back', async () => {
    const boom = new Error('gateway said no');
    const { deleter, onSettled, advance } = harness(() => Promise.reject(boom));
    deleter.schedule(['a']);
    advance(UNDO_DELETE_MS);
    await Promise.resolve();
    await Promise.resolve();
    expect(onSettled).toHaveBeenCalledWith(['a'], boom);
  });

  it('tracks the pending ids so the table can hide them meanwhile', () => {
    const { deleter, pendingStates, advance } = harness();
    deleter.schedule(['b', 'a']);
    expect(pendingStates.at(-1)).toEqual(['a', 'b']);
    advance(UNDO_DELETE_MS);
    expect(pendingStates.at(-1)).toEqual([]);
  });
});

describe('when a delete needs a typed confirmation instead', () => {
  it('defers 1-19 keys and asks for DELETE <n> from 20, or for any filter-wide scope', () => {
    expect(canDeferDelete(1, false)).toBe(true);
    expect(canDeferDelete(UNDO_DELETE_MAX, false)).toBe(true);
    expect(canDeferDelete(UNDO_DELETE_MAX + 1, false)).toBe(false);
    expect(canDeferDelete(3, true)).toBe(false);
    expect(deleteGuardPhrase(3, false)).toBeUndefined();
    expect(deleteGuardPhrase(20, false)).toBe('DELETE 20');
    expect(deleteGuardPhrase(7, true)).toBe('DELETE 7');
  });
});
