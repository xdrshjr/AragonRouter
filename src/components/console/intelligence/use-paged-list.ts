'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError } from '@/components/console/api';
import type { Page } from '@/components/console/intelligence/intelligence-types';

export interface PagedList<T> {
  rows: T[];
  /** True until the first page of the current key arrived. */
  loading: boolean;
  /** True while a following page is loading. */
  loadingMore: boolean;
  error: ApiError | null;
  hasMore: boolean;
  loadMore: () => void;
  refresh: () => void;
  setRows: (update: (rows: T[]) => T[]) => void;
}

/**
 * A cursor-paged list that restarts whenever `key` changes and appends on `loadMore`.
 * The previous request is aborted on a key change, so a slow page can never overwrite a
 * newer filter's rows.
 */
export function usePagedList<T>(
  load: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  key: string,
): PagedList<T> {
  const [rows, setRows] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController | null>(null);

  const fetchPage = useCallback((after: string | null, replace: boolean) => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    if (replace) setLoading(true);
    else setLoadingMore(true);
    loadRef
      .current(after, next.signal)
      .then((page) => {
        if (next.signal.aborted) return;
        setRows((current) => (replace ? page.rows : [...current, ...page.rows]));
        setCursor(page.nextCursor);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (next.signal.aborted || isAbortError(cause)) return;
        setError(cause instanceof ApiError ? cause : new ApiError('The request failed.', 0, 'network'));
      })
      .finally(() => {
        if (next.signal.aborted) return;
        setLoading(false);
        setLoadingMore(false);
      });
  }, []);

  useEffect(() => {
    fetchPage(null, true);
    return () => {
      controller.current?.abort();
    };
  }, [key, nonce, fetchPage]);

  return {
    rows,
    loading,
    loadingMore,
    error,
    hasMore: cursor !== null,
    loadMore: () => {
      if (cursor !== null) fetchPage(cursor, false);
    },
    refresh: () => {
      setNonce((current) => current + 1);
    },
    setRows: (update) => {
      setRows(update);
    },
  };
}
