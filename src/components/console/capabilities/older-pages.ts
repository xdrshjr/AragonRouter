/**
 * The "load older" tail of a cursor-paged admin feed, with no framework in it so the ordering
 * rules can be tested with plain promises (the hook in `use-older-pages.ts` only wires it to
 * React state).
 *
 * The rule it exists for: a page requested for a list that has since changed (another
 * filter, another upstream, newer rows in front of the first page) must never land on the
 * new list.
 * Every `reset` therefore starts a new generation, aborts the request in flight and turns its
 * late answer into a no-op.
 */

import { isAbortError } from '@/components/console/api';

/** A page of a cursor-paged list, whatever it lists. */
export interface CursorPage<T> {
  data: T[];
  nextCursor: string | null;
}

/** What the feed shows below its first page. */
export interface OlderPagesState<T> {
  rows: T[];
  /** The cursor of the next older page; `null` when there is none. */
  cursor: string | null;
  isLoading: boolean;
}

export interface OlderPagesOptions<T> {
  /** Fetch the page after `cursor`; `signal` aborts when the tail is dropped. */
  fetchPage: (cursor: string, signal: AbortSignal) => Promise<CursorPage<T>>;
  /** Called with every new state. */
  onChange: (state: OlderPagesState<T>) => void;
  /** Called once for a failed request of the *current* generation; never for an abort. */
  onFailure: (cause: unknown) => void;
}

export interface OlderPagesLoader<T> {
  /** Drop what was loaded and continue from `firstCursor` (the first page's `nextCursor`). */
  reset: (firstCursor: string | null) => void;
  /** Load the next older page; a no-op without a cursor or while a request is in flight. */
  loadMore: () => Promise<void>;
  /** Abort the request in flight; call when the owner goes away. */
  dispose: () => void;
}

const EMPTY: OlderPagesState<never> = { rows: [], cursor: null, isLoading: false };

/** Create the loader of one feed. */
export function createOlderPagesLoader<T>(options: OlderPagesOptions<T>): OlderPagesLoader<T> {
  let state: OlderPagesState<T> = EMPTY;
  let generation = 0;
  let inFlight: AbortController | null = null;

  const publish = (next: OlderPagesState<T>): void => {
    state = next;
    options.onChange(state);
  };

  const reset = (firstCursor: string | null): void => {
    generation += 1;
    inFlight?.abort();
    inFlight = null;
    publish({ rows: [], cursor: firstCursor, isLoading: false });
  };

  const loadMore = async (): Promise<void> => {
    const cursor = state.cursor;
    if (cursor === null || inFlight !== null) return;
    const mine = generation;
    const controller = new AbortController();
    inFlight = controller;
    publish({ ...state, isLoading: true });
    try {
      const page = await options.fetchPage(cursor, controller.signal);
      if (mine !== generation) return;
      inFlight = null;
      publish({ rows: [...state.rows, ...page.data], cursor: page.nextCursor, isLoading: false });
    } catch (cause) {
      if (mine !== generation) return;
      inFlight = null;
      publish({ ...state, isLoading: false });
      if (!isAbortError(cause)) options.onFailure(cause);
    }
  };

  const dispose = (): void => {
    generation += 1;
    inFlight?.abort();
    inFlight = null;
  };

  return { reset, loadMore, dispose };
}
