'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
} from 'react';
import {
  ApiError,
  describeApiFailure,
  isAbortError,
  listCredentialIds,
  listCredentials,
} from '@/components/console/api';
import { collectCredentials } from '@/components/console/providers/collect-credentials';
import { shouldRereadOnReturn } from '@/components/console/credential-view';
import {
  INITIAL_FILTERS,
  INITIAL_POOL_STATE,
  INITIAL_SORT,
  matchingTotal,
  nextSort,
  reducePool,
  restoredPageSize,
  type PoolAction,
  type PoolFilters,
  type PoolListState,
  type PoolSort,
  type PoolView,
} from '@/components/console/providers/credential-pool-state';
import {
  NO_SELECTION,
  addSelected,
  loadedIds,
  removeSelected,
  selectRange,
  toggleSelected,
} from '@/components/console/providers/pool-selection';
import {
  useInitialPoolView,
  usePoolUrlSync,
} from '@/components/console/providers/use-pool-url';
import {
  CREDENTIAL_PAGE_SIZE,
  type CredentialFilter,
  type CredentialPublic,
  type CredentialSortKey,
  type CredentialStatusFilter,
} from '@/components/console/types';

/**
 * Short enough that typing feels live: a pool search is one indexed query, and the browser
 * acceptance (B-14) budgets 300 ms from keystroke to updated list, debounce included.
 */
const SEARCH_DEBOUNCE_MS = 150;

/** The value, but only after it has stopped changing for `delayMs`. */
function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return debounced;
}

function failureOf(error: unknown): { message: string; status: number } {
  return {
    message: describeApiFailure(error),
    status: error instanceof ApiError ? error.status : 0,
  };
}

/** Priority order, ascending, is the only listing the gateway pages by cursor. */
function usesCursor(sort: PoolSort): boolean {
  return sort.sort === INITIAL_SORT.sort && sort.order === INITIAL_SORT.order;
}

interface PoolLoader {
  state: PoolListState;
  loadMore: () => Promise<void>;
  reload: () => void;
  patch: (credentials: readonly CredentialPublic[]) => void;
  remove: (ids: ReadonlySet<string>) => void;
  /** Bring rows back after a delete was undone. */
  restore: (credentials: readonly CredentialPublic[]) => void;
  refreshSummary: () => Promise<void>;
  /**
   * Record that a write landed. Coming back to the page then re-reads the list - but only
   * if something was written since the last read, so an untouched page sends nothing.
   */
  noteWrite: () => void;
}

type PoolDispatch = Dispatch<PoolAction>;

/** When the list was last read and last written: the input of {@link shouldRereadOnReturn}. */
interface ReadStamps {
  lastReadAt: MutableRefObject<number>;
  lastWriteAt: MutableRefObject<number>;
}

/** Fetches the first page whenever the provider, the view or `nonce` change. */
function useFirstPage(
  providerId: string,
  filters: PoolFilters,
  sort: PoolSort,
  nonce: number,
  options: { dispatch: PoolDispatch; initialPages: number; onLoaded: () => void },
  moreController: MutableRefObject<AbortController | null>,
): void {
  const requestId = useRef(0);
  // A link with `page=N` shows N pages on arrival; every later reload starts at page one.
  const pendingPages = useRef(options.initialPages);
  const { dispatch } = options;
  useEffect(() => {
    const controller = new AbortController();
    requestId.current += 1;
    const id = requestId.current;
    dispatch({ type: 'first-page-requested' });
    const restored = pendingPages.current > 1;
    const limit = restored ? restoredPageSize(pendingPages.current) : CREDENTIAL_PAGE_SIZE;
    const query = { search: filters.search, status: filters.status, limit, ...sort };
    listCredentials(providerId, query, controller.signal)
      .then((page) => {
        if (id !== requestId.current) return;
        pendingPages.current = 1;
        options.onLoaded();
        dispatch({ type: 'first-page-loaded', page });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error) || id !== requestId.current) return;
        dispatch({ type: 'request-failed', append: false, ...failureOf(error) });
      });
    return () => {
      controller.abort();
      moreController.current?.abort();
      moreController.current = null;
    };
  }, [providerId, filters.search, filters.status, sort, nonce, dispatch, moreController, options]);
}

interface MoreArgs {
  cursor: string | null;
  consumed: number;
  hasMore: boolean;
}

/** "Load more": the next page after the cursor (priority order) or `offset`; one at a time. */
function useLoadMore(
  providerId: string,
  view: { filters: PoolFilters; sort: PoolSort },
  more: MoreArgs,
  deps: { dispatch: PoolDispatch; moreController: MutableRefObject<AbortController | null> },
): () => Promise<void> {
  const latest = useRef(more);
  latest.current = more;
  const { filters, sort } = view;
  const { dispatch, moreController } = deps;
  return useCallback(async () => {
    const { cursor, consumed, hasMore } = latest.current;
    const cursorMode = usesCursor(sort);
    if (cursorMode ? cursor === null : !hasMore) return;
    if (moreController.current !== null) return;
    const controller = new AbortController();
    moreController.current = controller;
    dispatch({ type: 'more-requested' });
    const paging = cursorMode ? { cursor } : { offset: consumed };
    const query = {
      search: filters.search,
      status: filters.status,
      limit: CREDENTIAL_PAGE_SIZE,
      ...sort,
      ...paging,
    };
    try {
      const page = await listCredentials(providerId, query, controller.signal);
      if (!controller.signal.aborted) dispatch({ type: 'more-loaded', page });
    } catch (error) {
      if (!controller.signal.aborted && !isAbortError(error)) {
        dispatch({ type: 'request-failed', append: true, ...failureOf(error) });
      }
    } finally {
      if (moreController.current === controller) moreController.current = null;
    }
  }, [providerId, filters.search, filters.status, sort, dispatch, moreController]);
}

/** Re-read only the pool counters (one tiny request) after a local patch. */
function useSummaryRefresh(providerId: string, dispatch: PoolDispatch): () => Promise<void> {
  return useCallback(async () => {
    try {
      const page = await listCredentials(providerId, { limit: 1 });
      dispatch({ type: 'summary-updated', summary: page.summary });
    } catch {
      // Best effort: the counters are corrected by the next full load, and a failing
      // request has already been reported (or raised the session signal) by the transport.
    }
  }, [providerId, dispatch]);
}

/**
 * Read the list again when the page comes back to the foreground.
 *
 * A bfcache restoration hands back a frozen DOM, so it always re-reads; a plain tab switch
 * only re-reads when a write happened since the last load. `pageshow` is the necessary
 * half (a refresh inside the undo window used to show a key that was never deleted).
 */
function useRereadOnReturn(reload: () => void, stamps: ReadStamps): void {
  const { lastReadAt, lastWriteAt } = stamps;
  useEffect(() => {
    const reread = (persisted: boolean): void => {
      const due = shouldRereadOnReturn({
        lastReadAt: lastReadAt.current,
        lastWriteAt: lastWriteAt.current,
        persisted,
      });
      if (due) reload();
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      reread(event.persisted === true);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') reread(false);
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reload, lastReadAt, lastWriteAt]);
}

/** Pages of the filtered list, local patches, and the counters, behind one reducer. */
function usePoolLoader(
  providerId: string,
  view: { filters: PoolFilters; sort: PoolSort },
  initialPages: number,
): PoolLoader {
  const [state, dispatch] = useReducer(reducePool, INITIAL_POOL_STATE);
  const [nonce, setNonce] = useState(0);
  const moreController = useRef<AbortController | null>(null);
  const lastReadAt = useRef(0);
  const lastWriteAt = useRef(0);
  const onLoaded = useCallback(() => {
    lastReadAt.current = Date.now();
  }, []);
  const first = useMemo(
    () => ({ dispatch, initialPages, onLoaded }),
    [initialPages, onLoaded],
  );
  useFirstPage(providerId, view.filters, view.sort, nonce, first, moreController);
  const loadMore = useLoadMore(
    providerId,
    view,
    { cursor: state.nextCursor, consumed: state.consumed, hasMore: state.hasMore },
    { dispatch, moreController },
  );
  const refreshSummary = useSummaryRefresh(providerId, dispatch);

  const reload = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);
  const patch = useCallback((credentials: readonly CredentialPublic[]) => {
    dispatch({ type: 'patched', credentials });
  }, []);
  const remove = useCallback((ids: ReadonlySet<string>) => {
    dispatch({ type: 'removed', ids });
  }, []);
  const restore = useCallback((credentials: readonly CredentialPublic[]) => {
    dispatch({ type: 'restored', credentials });
  }, []);
  const noteWrite = useCallback(() => {
    lastWriteAt.current = Date.now();
  }, []);
  useRereadOnReturn(reload, { lastReadAt, lastWriteAt });

  return { state, loadMore, reload, patch, remove, restore, refreshSummary, noteWrite };
}

/** Keys picked by "select all N matching": the filter they were found with, and N. */
export interface MatchScope {
  filter: CredentialFilter;
  total: number;
}

export interface RowSelection {
  selected: ReadonlySet<string>;
  /** Set while the selection is exactly "everything the filter matched" (see below). */
  matchScope: MatchScope | null;
  toggleOne: (id: string, selected: boolean, shiftKey?: boolean) => void;
  toggleLoaded: (selected: boolean) => void;
  clearSelection: () => void;
  selectIds: (ids: readonly string[], scope?: MatchScope | null) => void;
  deselect: (ids: ReadonlySet<string>) => void;
}

/**
 * Selection by id; `resetKey` changing (a new filter) empties it.
 *
 * `matchScope` remembers that the selection is a whole filter's worth of keys. The next
 * bulk action then asks the gateway to act on the *filter* and to refuse if the number of
 * matches moved; the scope is dropped the moment the operator touches a single row.
 */
function useRowSelection(items: readonly CredentialPublic[], resetKey: string): RowSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION);
  const [matchScope, setMatchScope] = useState<MatchScope | null>(null);
  const anchor = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // A selection made under one filter must not silently carry into another view.
  useEffect(() => {
    setSelected(NO_SELECTION);
    setMatchScope(null);
    anchor.current = null;
  }, [resetKey]);

  const toggleOne = useCallback((id: string, on: boolean, shiftKey = false) => {
    setMatchScope(null);
    if (shiftKey && anchor.current !== null) {
      const range = selectRange(anchor.current, id, loadedIds(itemsRef.current));
      setSelected((current) => (on ? addSelected(current, range) : removeSelected(current, range)));
      return;
    }
    anchor.current = id;
    setSelected((current) => toggleSelected(current, id, on));
  }, []);
  const toggleLoaded = useCallback((on: boolean) => {
    const ids = loadedIds(itemsRef.current);
    setMatchScope(null);
    setSelected((current) => (on ? addSelected(current, ids) : removeSelected(current, ids)));
  }, []);
  const clearSelection = useCallback(() => {
    setSelected(NO_SELECTION);
    setMatchScope(null);
    anchor.current = null;
  }, []);
  const selectIds = useCallback((ids: readonly string[], scope: MatchScope | null = null) => {
    setSelected(new Set(ids));
    setMatchScope(scope);
  }, []);
  const deselect = useCallback((ids: ReadonlySet<string>) => {
    setMatchScope(null);
    setSelected((current) => removeSelected(current, ids));
  }, []);
  return { selected, matchScope, toggleOne, toggleLoaded, clearSelection, selectIds, deselect };
}

export interface PoolFilterControls {
  filters: PoolFilters;
  sort: PoolSort;
  searchInput: string;
  setSearchInput: (value: string) => void;
  setStatus: (status: CredentialStatusFilter) => void;
  /** Header press: ascending, descending, then back to priority order. */
  setSort: (key: CredentialSortKey) => void;
  /** Pick a column and direction directly (the narrow-screen picker). */
  setSortTo: (key: CredentialSortKey, order: PoolSort['order']) => void;
  clearFilters: () => void;
  hasFilters: boolean;
}

/** Search box (debounced, applied server side), the status segment and the sort order. */
function usePoolFilters(initial: PoolView): PoolFilterControls {
  const [status, setStatus] = useState<CredentialStatusFilter>(initial.filters.status);
  const [searchInput, setSearchInput] = useState(initial.filters.search);
  const [sort, setSortState] = useState<PoolSort>(initial.sort);
  const search = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS);
  const filters = useMemo<PoolFilters>(() => ({ search, status }), [search, status]);
  const clearFilters = useCallback(() => {
    setSearchInput(INITIAL_FILTERS.search);
    setStatus(INITIAL_FILTERS.status);
  }, []);
  const setSort = useCallback((key: CredentialSortKey) => {
    setSortState((current) => nextSort(current, key));
  }, []);
  const setSortTo = useCallback((key: CredentialSortKey, order: PoolSort['order']) => {
    setSortState({ sort: key, order });
  }, []);
  const hasFilters = filters.search.length > 0 || filters.status !== 'all';
  return {
    filters,
    sort,
    searchInput,
    setSearchInput,
    setStatus,
    setSort,
    setSortTo,
    clearFilters,
    hasFilters,
  };
}

export interface CredentialPool extends PoolLoader, PoolFilterControls, RowSelection {
  /** Keys the current view matches, or `null` when it cannot be told. */
  total: number | null;
  /** Page through the whole view; `null` when a newer request superseded it. */
  collectView: (onProgress?: (loaded: number) => void) => Promise<CredentialPublic[] | null>;
  /** Drop rows from the table and from the selection. */
  removeAndDeselect: (ids: ReadonlySet<string>) => void;
  /** "Select all N matching": one id request, then the whole filter is selected. */
  selectMatching: () => Promise<number>;
}

/**
 * Everything the key workbench reads and changes: the filtered, sorted, paged list, the
 * view (mirrored into the address), the row selection and the local patches that keep the
 * table truthful between fetches.
 */
export function useCredentialPool(providerId: string): CredentialPool {
  const initial = useInitialPoolView();
  const controls = usePoolFilters(initial);
  const { filters, sort } = controls;
  const loader = usePoolLoader(providerId, { filters, sort }, initial.pages);
  const selection = useRowSelection(loader.state.items, `${filters.search}|${filters.status}`);
  const collecting = useRef<AbortController | null>(null);
  const { remove } = loader;
  const { deselect, selectIds } = selection;
  const loadedPages = Math.max(1, Math.ceil(loader.state.consumed / CREDENTIAL_PAGE_SIZE));
  usePoolUrlSync({ filters, sort, pages: loadedPages });

  useEffect(
    () => () => {
      collecting.current?.abort();
    },
    [],
  );

  const collectView = useCallback(
    async (onProgress?: (loaded: number) => void) => {
      collecting.current?.abort();
      const controller = new AbortController();
      collecting.current = controller;
      try {
        return await collectCredentials(providerId, filters, controller.signal, onProgress);
      } catch (error) {
        if (isAbortError(error)) return null;
        throw error;
      }
    },
    [providerId, filters],
  );

  const removeAndDeselect = useCallback(
    (ids: ReadonlySet<string>) => {
      remove(ids);
      deselect(ids);
    },
    [remove, deselect],
  );

  const selectMatching = useCallback(async () => {
    const filter: CredentialFilter = { search: filters.search, status: filters.status };
    const scope = await listCredentialIds(providerId, filter);
    // A truncated list is not "everything": act on the ids, not on the filter.
    selectIds(scope.ids, scope.truncated ? null : { filter, total: scope.total });
    return scope.ids.length;
  }, [providerId, filters, selectIds]);

  return {
    ...loader,
    ...controls,
    ...selection,
    total: loader.state.total ?? matchingTotal(loader.state.summary, filters),
    collectView,
    removeAndDeselect,
    selectMatching,
  };
}
