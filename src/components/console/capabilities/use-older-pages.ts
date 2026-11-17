'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createOlderPagesLoader,
  type CursorPage,
  type OlderPagesState,
} from '@/components/console/capabilities/older-pages';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';

export interface UseOlderPagesOptions<T> {
  /** What is being listed (filters, source). A change drops everything loaded so far. */
  scopeKey: string;
  /**
   * The first page this tail continues. The tail starts over when that page's `nextCursor`
   * changes (rows were added in front, so the older pages no longer join up), not on every
   * reload: a feed that refreshes by itself would otherwise throw away what the reader just
   * paged in.
   */
  firstPage: { nextCursor: string | null } | null;
  /** Fetch the page after `cursor`; `signal` aborts when the tail is dropped. */
  fetchPage: (cursor: string, signal: AbortSignal) => Promise<CursorPage<T>>;
}

/**
 * The pages after the first one of an admin feed, whose query owns the first page. The
 * ordering rules (a stale page is discarded, a failure says so) live in
 * `createOlderPagesLoader`; this only binds it to React state and the failure toast.
 */
export function useOlderPages<T>({ scopeKey, firstPage, fetchPage }: UseOlderPagesOptions<T>) {
  const reportFailure = useFailureToast();
  const firstCursor = firstPage?.nextCursor ?? null;
  // The scope the first page was fetched for. While the query of a new scope is still on its
  // way, `firstPage` is the previous scope's page (the query keeps showing it), and its cursor
  // must not be continued with the new scope's filters.
  const firstScope = useRef({ firstPage, scopeKey });
  if (firstScope.current.firstPage !== firstPage) firstScope.current = { firstPage, scopeKey };
  const isFirstPageStale = firstScope.current.scopeKey !== scopeKey;
  const [state, setState] = useState<OlderPagesState<T>>({
    rows: [],
    cursor: null,
    isLoading: false,
  });
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const failureRef = useRef(reportFailure);
  failureRef.current = reportFailure;
  const loader = useMemo(
    () =>
      createOlderPagesLoader<T>({
        fetchPage: (cursor, signal) => fetchRef.current(cursor, signal),
        onChange: setState,
        onFailure: (cause) => {
          failureRef.current(cause, 'capability.feed.loadMoreFailed');
        },
      }),
    [],
  );

  useEffect(() => {
    loader.reset(isFirstPageStale ? null : firstCursor);
  }, [loader, scopeKey, firstCursor, isFirstPageStale]);

  useEffect(
    () => () => {
      loader.dispose();
    },
    [loader],
  );

  return {
    rows: state.rows,
    canLoadMore: state.cursor !== null,
    isLoadingMore: state.isLoading,
    loadMore: loader.loadMore,
  };
}
