import { EMPTY_CREDENTIAL_SUMMARY } from '@/components/console/credential-view';
import {
  CREDENTIAL_ALL_STATUS_FILTERS,
  CREDENTIAL_PAGE_SIZE,
  CREDENTIAL_PAGE_SIZE_MAX,
  CREDENTIAL_SORT_KEYS,
  type CredentialListPage,
  type CredentialPublic,
  type CredentialSortKey,
  type CredentialStatusFilter,
  type CredentialSummary,
  type SortOrder,
} from '@/components/console/types';

/**
 * State of the key list: pages accumulated by "Load more", the pool counters and the
 * request phase. A pure reducer, so the paging and patching rules are testable without a
 * browser, and the hook that owns it stays about *when* to fetch.
 */

export interface PoolFilters {
  search: string;
  status: CredentialStatusFilter;
}

export const INITIAL_FILTERS: PoolFilters = { search: '', status: 'all' };

export interface PoolSort {
  sort: CredentialSortKey;
  order: SortOrder;
}

export const INITIAL_SORT: PoolSort = { sort: 'priority', order: 'asc' };

/**
 * Next order when a column header is activated: a new column starts ascending, the same
 * column flips, and priority-ascending is the neutral state a third press returns to.
 */
export function nextSort(current: PoolSort, key: CredentialSortKey): PoolSort {
  if (current.sort !== key) return { sort: key, order: 'asc' };
  if (current.order === 'asc') return { sort: key, order: 'desc' };
  return INITIAL_SORT;
}

/** `aria-sort` value of a header cell. */
export function ariaSortOf(
  current: PoolSort,
  key: CredentialSortKey,
): 'ascending' | 'descending' | 'none' {
  if (current.sort !== key) return 'none';
  return current.order === 'asc' ? 'ascending' : 'descending';
}

/* ------------------------------------------------------------------- URL state --- */

/** The part of the view that survives a reload and can be shared as a link. */
export interface PoolView {
  filters: PoolFilters;
  sort: PoolSort;
  /** Pages of keys loaded so far ("Load more" presses + 1); only restored, never required. */
  pages: number;
}

export const INITIAL_VIEW: PoolView = { filters: INITIAL_FILTERS, sort: INITIAL_SORT, pages: 1 };

export const POOL_URL_KEYS = ['status', 'q', 'sort', 'order', 'page'] as const;
const SEARCH_URL_MAX = 100;
const PAGES_MAX = Math.floor(CREDENTIAL_PAGE_SIZE_MAX / CREDENTIAL_PAGE_SIZE);

/** Anything that reads like `URLSearchParams.get`. */
export interface ParamReader {
  get: (name: string) => string | null;
}

function pageCount(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, PAGES_MAX);
}

/** Read a view from a query string; every invalid value falls back to its default. */
export function parsePoolUrl(params: ParamReader): PoolView {
  const status = params.get('status');
  const sort = params.get('sort');
  const order = params.get('order');
  const q = (params.get('q') ?? '').trim().slice(0, SEARCH_URL_MAX);
  return {
    filters: {
      search: q,
      status: (CREDENTIAL_ALL_STATUS_FILTERS as readonly (string | null)[]).includes(status)
        ? (status as CredentialStatusFilter)
        : INITIAL_FILTERS.status,
    },
    sort: {
      sort: (CREDENTIAL_SORT_KEYS as readonly (string | null)[]).includes(sort)
        ? (sort as CredentialSortKey)
        : INITIAL_SORT.sort,
      order: order === 'desc' ? 'desc' : 'asc',
    },
    pages: pageCount(params.get('page')),
  };
}

/** The view as a query string (leading `?`, or `''` for the default view). */
export function serializePoolUrl(view: PoolView): string {
  const params = new URLSearchParams();
  if (view.filters.status !== INITIAL_FILTERS.status) params.set('status', view.filters.status);
  const search = view.filters.search.trim().slice(0, SEARCH_URL_MAX);
  if (search.length > 0) params.set('q', search);
  if (view.sort.sort !== INITIAL_SORT.sort) params.set('sort', view.sort.sort);
  if (view.sort.order !== INITIAL_SORT.order) params.set('order', view.sort.order);
  if (view.pages > 1) params.set('page', String(Math.min(view.pages, PAGES_MAX)));
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

/**
 * `search` of the current location with the pool's keys replaced by `view`, so a
 * parameter that is not ours (a tab, a debug flag) is left alone.
 */
export function mergePoolUrl(currentSearch: string, view: PoolView): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of POOL_URL_KEYS) params.delete(key);
  const ours = new URLSearchParams(serializePoolUrl(view));
  ours.forEach((value, key) => params.set(key, value));
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

/** The page size to request so a restored `page=N` shows the same rows as before. */
export function restoredPageSize(pages: number): number {
  return Math.min(CREDENTIAL_PAGE_SIZE_MAX, Math.max(1, pages) * CREDENTIAL_PAGE_SIZE);
}

export type PoolPhase = 'loading' | 'ready' | 'error';

export interface PoolListState {
  phase: PoolPhase;
  items: CredentialPublic[];
  nextCursor: string | null;
  /** Keys the current filters match, as the gateway counted them; `null` when unknown. */
  total: number | null;
  /** Rows taken from the gateway so far (the next `offset`); local deletes lower it. */
  consumed: number;
  /** More rows exist beyond `consumed` (offset paging, where there is no cursor). */
  hasMore: boolean;
  summary: CredentialSummary;
  /** Message of the failed request; shown instead of the table on the first page. */
  errorMessage: string | null;
  /** HTTP status of that failure (0 when the request never completed). */
  errorStatus: number | null;
  /** The first page is being (re)fetched while the old rows stay on screen. */
  refreshing: boolean;
  loadingMore: boolean;
}

export const INITIAL_POOL_STATE: PoolListState = {
  phase: 'loading',
  items: [],
  nextCursor: null,
  total: null,
  consumed: 0,
  hasMore: false,
  summary: EMPTY_CREDENTIAL_SUMMARY,
  errorMessage: null,
  errorStatus: null,
  refreshing: true,
  loadingMore: false,
};

export type PoolAction =
  | { type: 'first-page-requested' }
  | { type: 'more-requested' }
  | { type: 'first-page-loaded'; page: CredentialListPage }
  | { type: 'more-loaded'; page: CredentialListPage }
  | { type: 'request-failed'; message: string; status: number; append: boolean }
  | { type: 'patched'; credentials: readonly CredentialPublic[] }
  | { type: 'removed'; ids: ReadonlySet<string> }
  | { type: 'restored'; credentials: readonly CredentialPublic[] }
  | { type: 'summary-updated'; summary: CredentialSummary };

/** Append a page, dropping any row already held (a write may shift the cursor window). */
function appendUnique(
  current: readonly CredentialPublic[],
  incoming: readonly CredentialPublic[],
): CredentialPublic[] {
  const known = new Set(current.map((item) => item.id));
  return [...current, ...incoming.filter((item) => !known.has(item.id))];
}

function patchItems(
  items: readonly CredentialPublic[],
  patches: readonly CredentialPublic[],
): CredentialPublic[] {
  const byId = new Map(patches.map((item) => [item.id, item]));
  return items.map((item) => byId.get(item.id) ?? item);
}

/** Put rows back after a delete failed or was undone, in priority order. */
function restoreItems(
  state: PoolListState,
  credentials: readonly CredentialPublic[],
): Pick<PoolListState, 'items' | 'total' | 'consumed' | 'hasMore'> {
  const known = new Set(state.items.map((item) => item.id));
  const back = credentials.filter((item) => !known.has(item.id));
  const items = [...state.items, ...back].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
  const total = state.total === null ? null : state.total + back.length;
  const consumed = state.consumed + back.length;
  return { items, total, consumed, hasMore: hasMoreAfter(total, consumed) };
}

/** Offset paging has no cursor: it is over when the gateway's count has been consumed. */
function hasMoreAfter(total: number | null, consumed: number): boolean {
  return total !== null && consumed < total;
}

export function reducePool(state: PoolListState, action: PoolAction): PoolListState {
  switch (action.type) {
    case 'first-page-requested':
      return { ...state, refreshing: true, errorMessage: null, errorStatus: null };
    case 'more-requested':
      return { ...state, loadingMore: true, errorMessage: null, errorStatus: null };
    case 'first-page-loaded':
      return {
        ...state,
        phase: 'ready',
        items: action.page.data,
        nextCursor: action.page.nextCursor,
        total: action.page.total ?? null,
        consumed: action.page.data.length,
        hasMore: hasMoreAfter(action.page.total ?? null, action.page.data.length),
        summary: action.page.summary,
        errorMessage: null,
        errorStatus: null,
        refreshing: false,
        loadingMore: false,
      };
    case 'more-loaded': {
      const consumed = state.consumed + action.page.data.length;
      const total = action.page.total ?? state.total;
      return {
        ...state,
        items: appendUnique(state.items, action.page.data),
        nextCursor: action.page.nextCursor,
        total,
        consumed,
        hasMore: hasMoreAfter(total, consumed),
        summary: action.page.summary,
        loadingMore: false,
      };
    }
    case 'request-failed':
      return {
        ...state,
        phase: action.append ? state.phase : 'error',
        refreshing: false,
        loadingMore: false,
        errorMessage: action.message,
        errorStatus: action.status,
      };
    case 'patched':
      return { ...state, items: patchItems(state.items, action.credentials) };
    case 'removed': {
      const items = state.items.filter((item) => !action.ids.has(item.id));
      const gone = state.items.length - items.length;
      const total = state.total === null ? null : Math.max(0, state.total - gone);
      const consumed = Math.max(0, state.consumed - gone);
      return { ...state, items, total, consumed, hasMore: hasMoreAfter(total, consumed) };
    }
    case 'restored':
      return { ...state, ...restoreItems(state, action.credentials) };
    case 'summary-updated':
      return { ...state, summary: action.summary };
  }
}

/**
 * How many keys the current view matches, when the pool counters can say.
 *
 * The counters are pool-wide, so they answer for the unfiltered view and the filters that
 * have a counter of their own; a search, or the Problems filter, leaves it unknown (`null`).
 */
export function matchingTotal(summary: CredentialSummary, filters: PoolFilters): number | null {
  if (filters.search.trim().length > 0) return null;
  switch (filters.status) {
    case 'all':
      return summary.total;
    case 'enabled':
      return summary.enabled;
    case 'disabled':
      return summary.disabled;
    case 'healthy':
      return summary.available;
    case 'cooling':
      return summary.cooling;
    case 'attention':
      return summary.attention;
    default:
      return null;
  }
}
