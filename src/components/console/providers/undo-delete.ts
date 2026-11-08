import { UNDO_DELETE_MAX, UNDO_DELETE_MS } from '@/components/console/types';

/**
 * The Undo half of a delete: plain logic with an injectable clock, no React and no network.
 *
 * The delete itself is **immediate** (`use-credential-actions` sends it before the row
 * leaves the table); what these offers buy is the button, not the request. That is why
 * there is nothing to flush, nothing to lose when the page disappears, and nothing that a
 * refresh can undo: by the time the toast appears, the keys are already gone from the
 * gateway, and the recycle bin (`credential_trash`, 24 h) is what a later undo - or a
 * restore after the toast is gone - addresses.
 */

/** One undo that can still be taken: what the toast's button holds on to. */
export interface UndoOffer {
  token: number;
  /** The keys the delete named; the local row snapshot when only some of them are loaded. */
  ids: readonly string[];
  /** The gateway batch, or `null` when the delete was split over several requests. */
  batchId: string | null;
}

export type TimerHandle = unknown;

export interface UndoOfferDeps {
  setTimer: (callback: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  /** How long an offer stays takeable; defaults to {@link UNDO_DELETE_MS}. */
  windowMs?: number;
}

export interface UndoOffers {
  /** Remember an undo and start its window; returns at once. */
  open: (ids: readonly string[], batchId: string | null) => UndoOffer;
  /** The offer, if its window is still open; one-shot (a second press does nothing). */
  take: (token: number) => UndoOffer | null;
  /** Forget an offer (after it was used, or after its restore came back). */
  close: (token: number) => void;
}

/**
 * Whether a delete of `count` keys offers Undo instead of a typed confirmation.
 *
 * Anything that is not "a few visible rows" - a filter-wide scope, or twenty keys and
 * more - asks for `DELETE <n>` instead, because a mis-click there destroys a pool.
 */
export function canUndoDelete(count: number, filterWide: boolean): boolean {
  return !filterWide && count >= 1 && count <= UNDO_DELETE_MAX;
}

/** What the confirm dialog must demand for a delete of this size, or `undefined`. */
export function deleteGuardPhrase(count: number, filterWide: boolean): string | undefined {
  return canUndoDelete(count, filterWide) ? undefined : `DELETE ${count}`;
}

export function createUndoOffers(deps: UndoOfferDeps): UndoOffers {
  const open = new Map<number, { offer: UndoOffer; timer: TimerHandle }>();
  const windowMs = deps.windowMs ?? UNDO_DELETE_MS;
  let nextToken = 1;

  const close = (token: number): void => {
    const held = open.get(token);
    if (!held) return;
    deps.clearTimer(held.timer);
    open.delete(token);
  };

  return {
    open(ids, batchId) {
      const offer: UndoOffer = { token: nextToken, ids: [...ids], batchId };
      nextToken += 1;
      // The timer only forgets the offer. It never sends anything: the delete already did.
      const timer = deps.setTimer(() => {
        open.delete(offer.token);
      }, windowMs);
      open.set(offer.token, { offer, timer });
      return offer;
    },
    take(token) {
      const held = open.get(token);
      if (!held) return null;
      close(token);
      return held.offer;
    },
    close,
  };
}
