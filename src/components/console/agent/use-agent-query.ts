'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getAgentPrefs, isAbortError, patchAgentPrefs } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { AgentPrefs, Page, PrefsPatch } from '@/components/console/agent/agent-types';
import { applyPrefsPatch } from '@/components/console/agent/agent-view';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { useAdminQuery, type AdminQueryState } from '@/components/console/use-admin-query';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

/** `useAdminQuery` plus the shell's "session expired" hand-off for a 401. */
export function useAgentQuery<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AdminQueryState<T> {
  const query = useAdminQuery(loader, deps);
  useSessionExpiryRedirect(query.error);
  return query;
}

/** Report a failed mutation as a danger toast with the localized sentence. */
export function useFailureToast(): (error: unknown) => void {
  const { t } = useI18n();
  const toast = useToast();
  return useCallback(
    (error: unknown) => {
      toast.push({
        title: t('agent.error.toastTitle'),
        description: describeAgentFailure(t, error),
        tone: 'danger',
      });
    },
    [t, toast],
  );
}

export interface CursorListState<T> {
  items: T[];
  loading: boolean;
  loadingMore: boolean;
  error: ApiError | null;
  hasMore: boolean;
  loadMore: () => void;
  refresh: () => void;
  /** Local edit after a mutation, so the row updates before the next refresh. */
  replace: (update: (items: T[]) => T[]) => void;
}

function toApiError(cause: unknown): ApiError {
  if (cause instanceof ApiError) return cause;
  const message = cause instanceof Error ? cause.message : 'The request failed unexpectedly.';
  return new ApiError(message, 0, 'network');
}

/**
 * A keyset-paged list: the first page loads when `deps` change (the previous request is
 * aborted and the rows reset), `loadMore` appends the next one, `refresh` reloads page one.
 */
export function useCursorList<T>(
  load: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  deps: readonly unknown[],
): CursorListState<T> {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setLoading(true);
    setError(null);
    loadRef
      .current(null, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems(page.data);
        setCursor(page.nextCursor);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbortError(cause)) return;
        setError(toApiError(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
    // `deps` is the caller's cache key by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const loadMore = useCallback(() => {
    if (cursor === null || loadingMore) return;
    const controller = new AbortController();
    active.current = controller;
    setLoadingMore(true);
    loadRef
      .current(cursor, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems((current) => [...current, ...page.data]);
        setCursor(page.nextCursor);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbortError(cause)) return;
        setError(toApiError(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMore(false);
      });
  }, [cursor, loadingMore]);

  const refresh = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);
  const replace = useCallback((update: (rows: T[]) => T[]) => {
    setItems((current) => update(current));
  }, []);

  useSessionExpiryRedirect(error);
  return { items, loading, loadingMore, error, hasMore: cursor !== null, loadMore, refresh, replace };
}

export interface PrefsController {
  prefs: AgentPrefs | null;
  loading: boolean;
  error: ApiError | null;
  /** Names of the fields currently being written (drives `pending` on switches). */
  pending: ReadonlySet<string>;
  reload: () => void;
  /**
   * Apply a patch optimistically. Resolves `true` when the server accepted it; on failure
   * the previous value is restored and a danger toast explains why.
   */
  update: (patch: PrefsPatch) => Promise<boolean>;
}

/** The member's preferences with optimistic updates and rollback. */
export function useAgentPrefs(): PrefsController {
  const query = useAgentQuery((signal) => getAgentPrefs(signal), []);
  const reportFailure = useFailureToast();
  const [local, setLocal] = useState<AgentPrefs | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef<AgentPrefs | null>(null);

  useEffect(() => {
    if (query.data) setLocal(query.data);
  }, [query.data]);
  latest.current = local;

  const update = useCallback(
    async (patch: PrefsPatch): Promise<boolean> => {
      const before = latest.current;
      if (before === null) return false;
      const fields = Object.keys(patch);
      setLocal(applyPrefsPatch(before, patch));
      setPending((current) => new Set([...current, ...fields]));
      try {
        const saved = await patchAgentPrefs(patch);
        setLocal(saved);
        return true;
      } catch (error) {
        setLocal(before);
        reportFailure(error);
        return false;
      } finally {
        setPending((current) => {
          const next = new Set(current);
          for (const field of fields) next.delete(field);
          return next;
        });
      }
    },
    [reportFailure],
  );

  return {
    prefs: local ?? query.data,
    loading: query.loading,
    error: query.error,
    pending,
    reload: query.refresh,
    update,
  };
}

/** A value that follows `value` after it has been stable for `delayMs` (search boxes). */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
