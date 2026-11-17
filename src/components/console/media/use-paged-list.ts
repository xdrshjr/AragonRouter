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
import {
  isRefreshOnly,
  mergeRefreshedFirstPage,
  type RestartKeys,
} from '@/components/console/media/merge-refresh';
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
  | { type: 'start'; isQuiet: boolean }
  | { type: 'first'; page: PagedPage<T> }
  | { type: 'refreshed'; page: PagedPage<T> }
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
      // leave the button spinning for good. A quiet refresh keeps the rows on screen: showing
      // the loading block would unmount them (and any viewer open over them).
      return {
        ...state,
        isLoading: action.isQuiet ? state.isLoading : true,
        isLoadingMore: false,
        error: null,
      };
    case 'first':
      return {
        ...state,
        items: action.page.data,
        cursor: action.page.nextCursor,
        isLoading: false,
      };
    case 'refreshed':
      // While a first page is still loading, the rows in state belong to the previous filter
      // and must not be merged into the new one.
      if (state.isLoading) return reduce(state, { type: 'first', page: action.page });
      return { ...state, ...mergeRefreshedFirstPage(state, action.page), error: null };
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

/**
 * Load page one again whenever one of the restart keys changes. A new filter or the refresh
 * button drops whatever is on screen; the Studio's refresh key merges the new page into it.
 */
function useFirstPage<T extends { id: string }>(
  { loadRef, generation, dispatch }: FirstPageInput<T>,
  keys: RestartKeys,
): void {
  const previousKeysRef = useRef<RestartKeys | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    const own = generation.current;
    const isQuiet = isRefreshOnly(previousKeysRef.current, keys);
    previousKeysRef.current = keys;
    dispatch({ type: 'start', isQuiet });
    loadRef
      .current(null, controller.signal)
      .then((page) => {
        if (own === generation.current) {
          dispatch({ type: isQuiet ? 'refreshed' : 'first', page });
        }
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
    // The restart keys are the caller's filter by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...keys.filter, keys.nonce, keys.refreshKey]);
}

/**
 * A keyset-paged list that restarts whenever its filter changes: the first page replaces the
 * list, "load more" appends the next one and drops repeats, and a response that belongs to an
 * older filter is ignored. `deps` is the filter, exactly like the cache key of `useAdminQuery`.
 *
 * `refreshKey` is the caller saying "something new may be there": the first page is fetched
 * again and merged in front of what is loaded, so the pages the member opened, the "load more"
 * position and anything open over the rows all stay.
 */
export function usePagedList<T extends { id: string }>(
  load: PageLoader<T>,
  deps: readonly unknown[],
  refreshKey = 0,
): PagedListState<T> {
  const [state, dispatch] = useReducer(
    reduce as (state: ListState<T>, action: ListAction<T>) => ListState<T>,
    INITIAL_STATE as ListState<T>,
  );
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const generation = useRef(0);

  useFirstPage({ loadRef, generation, dispatch }, { filter: deps, nonce, refreshKey });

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
