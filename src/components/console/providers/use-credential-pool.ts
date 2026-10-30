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
  listCredentials,
} from '@/components/console/api';
import { collectCredentials } from '@/components/console/providers/collect-credentials';
import {
  INITIAL_FILTERS,
  INITIAL_POOL_STATE,
  matchingTotal,
  reducePool,
  type PoolAction,
  type PoolFilters,
  type PoolListState,
} from '@/components/console/providers/credential-pool-state';
import {
  NO_SELECTION,
  addSelected,
  loadedIds,
  removeSelected,
  toggleSelected,
} from '@/components/console/providers/pool-selection';
import {
  CREDENTIAL_PAGE_SIZE,
  type CredentialPublic,
  type CredentialStatusFilter,
} from '@/components/console/types';

const SEARCH_DEBOUNCE_MS = 300;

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

interface PoolLoader {
  state: PoolListState;
  loadMore: () => Promise<void>;
  reload: () => void;
  patch: (credentials: readonly CredentialPublic[]) => void;
  remove: (ids: ReadonlySet<string>) => void;
  refreshSummary: () => Promise<void>;
}

type PoolDispatch = Dispatch<PoolAction>;

/** Fetches the first page whenever the provider, the filters or `nonce` change. */
function useFirstPage(
  providerId: string,
  filters: PoolFilters,
  nonce: number,
  dispatch: PoolDispatch,
  moreController: MutableRefObject<AbortController | null>,
): void {
  const requestId = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    requestId.current += 1;
    const id = requestId.current;
    dispatch({ type: 'first-page-requested' });
    const query = { search: filters.search, status: filters.status, limit: CREDENTIAL_PAGE_SIZE };
    listCredentials(providerId, query, controller.signal)
      .then((page) => {
        if (id === requestId.current) dispatch({ type: 'first-page-loaded', page });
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
  }, [providerId, filters.search, filters.status, nonce, dispatch, moreController]);
}

/** "Load more": the page after `cursor`, appended; one request at a time. */
function useLoadMore(
  providerId: string,
  filters: PoolFilters,
  cursor: string | null,
  dispatch: PoolDispatch,
  moreController: MutableRefObject<AbortController | null>,
): () => Promise<void> {
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  return useCallback(async () => {
    const next = cursorRef.current;
    if (next === null || moreController.current !== null) return;
    const controller = new AbortController();
    moreController.current = controller;
    dispatch({ type: 'more-requested' });
    const query = {
      search: filters.search,
      status: filters.status,
      limit: CREDENTIAL_PAGE_SIZE,
      cursor: next,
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
  }, [providerId, filters.search, filters.status, dispatch, moreController]);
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

/** Pages of the filtered list, local patches, and the counters, behind one reducer. */
function usePoolLoader(providerId: string, filters: PoolFilters): PoolLoader {
  const [state, dispatch] = useReducer(reducePool, INITIAL_POOL_STATE);
  const [nonce, setNonce] = useState(0);
  const moreController = useRef<AbortController | null>(null);
  useFirstPage(providerId, filters, nonce, dispatch, moreController);
  const loadMore = useLoadMore(providerId, filters, state.nextCursor, dispatch, moreController);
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

  return { state, loadMore, reload, patch, remove, refreshSummary };
}

export interface RowSelection {
  selected: ReadonlySet<string>;
  toggleOne: (id: string, selected: boolean) => void;
  toggleLoaded: (selected: boolean) => void;
  clearSelection: () => void;
  selectIds: (ids: readonly string[]) => void;
  deselect: (ids: ReadonlySet<string>) => void;
}

/** Selection by id; `resetKey` changing (a new filter) empties it. */
function useRowSelection(items: readonly CredentialPublic[], resetKey: string): RowSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION);

  // A selection made under one filter must not silently carry into another view.
  useEffect(() => {
    setSelected(NO_SELECTION);
  }, [resetKey]);

  const toggleOne = useCallback((id: string, on: boolean) => {
    setSelected((current) => toggleSelected(current, id, on));
  }, []);
  const toggleLoaded = useCallback(
    (on: boolean) => {
      const ids = loadedIds(items);
      setSelected((current) => (on ? addSelected(current, ids) : removeSelected(current, ids)));
    },
    [items],
  );
  const clearSelection = useCallback(() => {
    setSelected(NO_SELECTION);
  }, []);
  const selectIds = useCallback((ids: readonly string[]) => {
    setSelected(new Set(ids));
  }, []);
  const deselect = useCallback((ids: ReadonlySet<string>) => {
    setSelected((current) => removeSelected(current, ids));
  }, []);
  return { selected, toggleOne, toggleLoaded, clearSelection, selectIds, deselect };
}

export interface PoolFilterControls {
  filters: PoolFilters;
  searchInput: string;
  setSearchInput: (value: string) => void;
  setStatus: (status: CredentialStatusFilter) => void;
  clearFilters: () => void;
  hasFilters: boolean;
}

/** Search box (debounced, applied server side) plus the status segment. */
function usePoolFilters(): PoolFilterControls {
  const [status, setStatus] = useState<CredentialStatusFilter>(INITIAL_FILTERS.status);
  const [searchInput, setSearchInput] = useState(INITIAL_FILTERS.search);
  const search = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS);
  const filters = useMemo<PoolFilters>(() => ({ search, status }), [search, status]);
  const clearFilters = useCallback(() => {
    setSearchInput(INITIAL_FILTERS.search);
    setStatus(INITIAL_FILTERS.status);
  }, []);
  const hasFilters = filters.search.length > 0 || filters.status !== 'all';
  return { filters, searchInput, setSearchInput, setStatus, clearFilters, hasFilters };
}

export interface CredentialPool extends PoolLoader, PoolFilterControls, RowSelection {
  /** Keys the current view matches, or `null` when the pool counters cannot say. */
  total: number | null;
  /** Page through the whole view; `null` when a newer request superseded it. */
  collectView: (onProgress?: (loaded: number) => void) => Promise<CredentialPublic[] | null>;
  /** Drop rows from the table and from the selection. */
  removeAndDeselect: (ids: ReadonlySet<string>) => void;
}

/**
 * Everything the key workbench reads and changes: the filtered, paged list, the filters,
 * the row selection and the local patches that keep the table truthful between fetches.
 */
export function useCredentialPool(providerId: string): CredentialPool {
  const controls = usePoolFilters();
  const { filters } = controls;
  const loader = usePoolLoader(providerId, filters);
  const selection = useRowSelection(loader.state.items, `${filters.search}|${filters.status}`);
  const collecting = useRef<AbortController | null>(null);
  const { remove } = loader;
  const { deselect } = selection;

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

  return {
    ...loader,
    ...controls,
    ...selection,
    total: matchingTotal(loader.state.summary, filters),
    collectView,
    removeAndDeselect,
  };
}
