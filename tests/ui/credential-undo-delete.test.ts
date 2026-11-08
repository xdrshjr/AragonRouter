import { describe, expect, it } from 'vitest';
import {
  canUndoDelete,
  createUndoOffers,
  deleteGuardPhrase,
  type UndoOfferDeps,
} from '@/components/console/providers/undo-delete';
import { UNDO_DELETE_MAX, UNDO_DELETE_MS } from '@/components/console/types';

/**
 * The Undo half of a delete (AC-1 / AC-3, console side).
 *
 * The delete itself is immediate - it is sent by `use-credential-actions` before the row
 * leaves the table - so what is left to pin here is the offer: it exists for
 * {@link UNDO_DELETE_MS} only, it is one-shot, and its timer never sends a request.
 */

/** A manual clock: timers fire only when the test advances time. */
function harness(windowMs?: number) {
  let now = 0;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const deps: UndoOfferDeps = {
    setTimer: (run, ms) => {
      const handle = nextHandle;
      nextHandle += 1;
      timers.set(handle, { at: now + ms, run });
      return handle;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
    windowMs,
  };
  const offers = createUndoOffers(deps);
  const advance = (ms: number): void => {
    now += ms;
    for (const [handle, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(handle);
        timer.run();
      }
    }
  };
  return { offers, advance, timers };
}

describe('the undo offer of an immediate delete', () => {
  it('opens synchronously, without scheduling any request', () => {
    const { offers, timers } = harness();
    const offer = offers.open(['a', 'b'], 'batch-1');
    expect(offer).toEqual({ token: 1, ids: ['a', 'b'], batchId: 'batch-1' });
    // One timer, and it only forgets the offer: nothing is sent after the window either.
    expect(timers.size).toBe(1);
  });

  it('hands back the batch id inside the window and nothing after it', () => {
    const { offers, advance } = harness();
    const offer = offers.open(['a'], 'batch-7');
    advance(UNDO_DELETE_MS - 1);
    expect(offers.take(offer.token)).toEqual({ token: offer.token, ids: ['a'], batchId: 'batch-7' });
    // One-shot: the same press cannot be replayed into a second restore.
    expect(offers.take(offer.token)).toBeNull();
  });

  it('reports an expired window as null, not as an error', () => {
    const { offers, advance } = harness();
    const offer = offers.open(['a'], 'batch-7');
    advance(UNDO_DELETE_MS);
    expect(offers.take(offer.token)).toBeNull();
  });

  it('keeps several deletes independent', () => {
    const { offers, advance } = harness();
    const first = offers.open(['a'], 'batch-1');
    advance(5000);
    const second = offers.open(['b'], 'batch-2');
    advance(3000);
    expect(offers.take(first.token)).toBeNull();
    expect(offers.take(second.token)?.batchId).toBe('batch-2');
  });

  it('can be closed after the restore came back, and the timer is dropped', () => {
    const { offers, timers } = harness();
    const offer = offers.open(['a'], 'batch-1');
    offers.close(offer.token);
    expect(timers.size).toBe(0);
    expect(offers.take(offer.token)).toBeNull();
  });

  it('carries no batch when a delete was split over several requests', () => {
    const { offers } = harness();
    expect(offers.open(['a'], null).batchId).toBeNull();
  });

  it('does not keep the caller array alive (the ids are copied)', () => {
    const { offers } = harness();
    const ids = ['a'];
    const offer = offers.open(ids, 'batch-1');
    ids.push('b');
    expect(offer.ids).toEqual(['a']);
  });
});

describe('when a delete needs a typed confirmation instead', () => {
  it('offers Undo for 1-19 keys of the current view, and DELETE <n> beyond that', () => {
    expect(canUndoDelete(1, false)).toBe(true);
    expect(canUndoDelete(UNDO_DELETE_MAX, false)).toBe(true);
    expect(canUndoDelete(UNDO_DELETE_MAX + 1, false)).toBe(false);
    expect(canUndoDelete(3, true)).toBe(false);
    expect(deleteGuardPhrase(3, false)).toBeUndefined();
    expect(deleteGuardPhrase(20, false)).toBe('DELETE 20');
    expect(deleteGuardPhrase(7, true)).toBe('DELETE 7');
  });
});

describe('the finished delete flow has no delayed sender left', () => {
  it('exposes only open / take / close: nothing is waiting to be sent', () => {
    const { offers } = harness();
    expect(Object.keys(offers).sort()).toEqual(['close', 'open', 'take']);
  });
});
