import { EMPTY_CREDENTIAL_SUMMARY } from '@/components/console/credential-view';
import type {
  CredentialListPage,
  CredentialPublic,
  CredentialStatusFilter,
  CredentialSummary,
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

export type PoolPhase = 'loading' | 'ready' | 'error';

export interface PoolListState {
  phase: PoolPhase;
  items: CredentialPublic[];
  nextCursor: string | null;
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
        summary: action.page.summary,
        errorMessage: null,
        errorStatus: null,
        refreshing: false,
        loadingMore: false,
      };
    case 'more-loaded':
      return {
        ...state,
        items: appendUnique(state.items, action.page.data),
        nextCursor: action.page.nextCursor,
        summary: action.page.summary,
        loadingMore: false,
      };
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
    case 'removed':
      return { ...state, items: state.items.filter((item) => !action.ids.has(item.id)) };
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
