'use client';

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
} from 'react';
import { ApiError, isAbortError } from '@/components/console/api';
import { mergeById } from '@/components/console/media/studio-state';

export interface PagedPage<T> {
  data: T[];
  nextCursor: string | null;
}

export interface PagedListState<T> {
  items: T[];
  hasMore: boolean;
  /** First page of the current filter is loading. */
  isLoading: boolean;
  isLoadingMore: boolean;
  error: ApiError | null;
  refresh: () => void;
  loadMore: () => void;
  /** Change the loaded items in place (a job moved, an asset was deleted). */
  update: (change: (items: T[]) => T[]) => void;
}

interface ListState<T> {
  items: T[];
  cursor: string | null;
  isLoading: boolean;
  isLoadingMore: boolean;
  error: ApiError | null;
}

type ListAction<T> =
  | { type: 'start' }
  | { type: 'first'; page: PagedPage<T> }
  | { type: 'moreStart' }
  | { type: 'more'; page: PagedPage<T> }
  | { type: 'failed'; error: ApiError }
  | { type: 'update'; change: (items: T[]) => T[] };

const INITIAL_STATE: ListState<never> = {
  items: [],
  cursor: null,
  isLoading: true,
  isLoadingMore: false,
  error: null,
};

function reduce<T extends { id: string }>(
  state: ListState<T>,
  action: ListAction<T>,
): ListState<T> {
  switch (action.type) {
    case 'start':
      // A page that was loading when the list restarted is dropped on arrival; it must not
      // leave the button spinning for good.
      return { ...state, isLoading: true, isLoadingMore: false, error: null };
    case 'first':
      return {
        ...state,
        items: action.page.data,
        cursor: action.page.nextCursor,
        isLoading: false,
      };
    case 'moreStart':
      return { ...state, isLoadingMore: true };
    case 'more':
      return {
        ...state,
        items: mergeById(state.items, action.page.data),
        cursor: action.page.nextCursor,
        isLoadingMore: false,
      };
    case 'failed':
      return { ...state, error: action.error, isLoading: false, isLoadingMore: false };
    case 'update':
      return { ...state, items: action.change(state.items) };
  }
}

function toApiError(cause: unknown): ApiError {
  if (cause instanceof ApiError) return cause;
  const message = cause instanceof Error ? cause.message : 'The request failed unexpectedly.';
  return new ApiError(message, 0, 'network');
}

type PageLoader<T> = (cursor: string | null, signal: AbortSignal) => Promise<PagedPage<T>>;

interface FirstPageInput<T extends { id: string }> {
  loadRef: MutableRefObject<PageLoader<T>>;
  generation: MutableRefObject<number>;
  dispatch: Dispatch<ListAction<T>>;
}

/** Load page one again whenever `restartKey` changes, dropping whatever it replaces. */
function useFirstPage<T extends { id: string }>(
  { loadRef, generation, dispatch }: FirstPageInput<T>,
  restartKey: readonly unknown[],
): void {
  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    const own = generation.current;
    dispatch({ type: 'start' });
    loadRef
      .current(null, controller.signal)
      .then((page) => {
        if (own === generation.current) dispatch({ type: 'first', page });
      })
      .catch((cause: unknown) => {
        const isStale = controller.signal.aborted || isAbortError(cause);
        if (!isStale && own === generation.current) {
          dispatch({ type: 'failed', error: toApiError(cause) });
        }
      });
    return () => {
      controller.abort();
    };
    // The restart key is the caller's filter by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, restartKey);
}

/**
 * A keyset-paged list that restarts whenever its filter changes: the first page replaces the
 * list, "load more" appends the next one and drops repeats, and a response that belongs to an
 * older filter is ignored. `deps` is the filter, exactly like the cache key of `useAdminQuery`.
 */
export function usePagedList<T extends { id: string }>(
  load: PageLoader<T>,
  deps: readonly unknown[],
): PagedListState<T> {
  const [state, dispatch] = useReducer(
    reduce as (state: ListState<T>, action: ListAction<T>) => ListState<T>,
    INITIAL_STATE as ListState<T>,
  );
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const generation = useRef(0);

  useFirstPage({ loadRef, generation, dispatch }, [...deps, nonce]);

  const { cursor, isLoadingMore } = state;
  const loadMore = useCallback(() => {
    if (cursor === null || isLoadingMore) return;
    const own = generation.current;
    dispatch({ type: 'moreStart' });
    loadRef
      .current(cursor, new AbortController().signal)
      .then((page) => {
        if (own === generation.current) dispatch({ type: 'more', page });
      })
      .catch((cause: unknown) => {
        if (own === generation.current) dispatch({ type: 'failed', error: toApiError(cause) });
      });
  }, [cursor, isLoadingMore]);

  const refresh = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);
  const update = useCallback((change: (items: T[]) => T[]) => {
    dispatch({ type: 'update', change });
  }, []);

  return {
    items: state.items,
    hasMore: cursor !== null,
    isLoading: state.isLoading,
    isLoadingMore,
    error: state.error,
    refresh,
    loadMore,
    update,
  };
}
