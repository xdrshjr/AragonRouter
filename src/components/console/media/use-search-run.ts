'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  searchMedia,
  type SearchItemDto,
  type SearchKind,
  type SearchPageDto,
} from '@/components/console/api';
import type { Attribution } from '@/components/console/capability-types';
import { createLatestRequestGuard } from '@/components/console/media/latest-request';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import {
  buildSearchRequest,
  type SearchFilters,
} from '@/components/console/media/studio-forms';
import type { SearchLimits } from '@/components/console/media/studio-limits';
import { mergeById } from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ResultsState {
  items: SearchItemDto[];
  nextCursor: string | null;
  total: number;
  attribution: Attribution | null;
}

export interface SearchState {
  query: string;
  filters: SearchFilters;
  results: ResultsState | null;
  failure: string | null;
  isSearching: boolean;
  isLoadingMore: boolean;
}

export const EMPTY_SEARCH_STATE: SearchState = {
  query: '',
  filters: {},
  results: null,
  failure: null,
  isSearching: false,
  isLoadingMore: false,
};

/** One page of results, as the state wants it: appended to the list or replacing it. */
function withPage(current: SearchState, page: SearchPageDto, isMore: boolean): SearchState {
  const previous = isMore ? current.results : null;
  return {
    ...current,
    isSearching: false,
    isLoadingMore: false,
    results: {
      items: previous ? mergeById(previous.items, page.items) : page.items,
      nextCursor: page.nextCursor,
      total: page.total,
      attribution: page.attribution,
    },
  };
}

export interface SearchRunOptions {
  /** The kind the member has selected right now; an answer for another kind is dropped. */
  kindRef: MutableRefObject<SearchKind>;
  limits: SearchLimits;
  /** A search counts one unit of quota, so the counters are stale afterwards. */
  onSpent: () => void;
}

export interface SearchRunInput {
  query: string;
  filters: SearchFilters;
  /** `null` for the first page, the previous page's `nextCursor` for "load more". */
  cursor: string | null;
}

export interface SearchRun {
  state: SearchState;
  setState: Dispatch<SetStateAction<SearchState>>;
  run: (input: SearchRunInput) => Promise<void>;
  /** Drop the request in flight: its answer belongs to a result set that is gone. */
  cancelPending: () => void;
}

/**
 * The state of one search session and the call that fills it. A page that arrives after the
 * member switched kind, or after they sent a newer search, belongs to a result set that is
 * gone, so it is ignored; the older request is aborted as well (RW-11).
 */
export function useSearchRun({ kindRef, limits, onSpent }: SearchRunOptions): SearchRun {
  const { t } = useI18n();
  const toast = useToast();
  const [state, setState] = useState<SearchState>(EMPTY_SEARCH_STATE);
  const latest = useMemo(createLatestRequestGuard, []);
  useEffect(
    () => () => {
      latest.cancel();
    },
    [latest],
  );

  const run = useCallback(
    async ({ query, filters, cursor }: SearchRunInput) => {
      const kind = kindRef.current;
      const isMore = cursor !== null;
      const attempt = latest.begin();
      const isWanted = (): boolean => attempt.isCurrent() && kindRef.current === kind;
      setState((current) => ({
        ...current,
        failure: null,
        isSearching: !isMore,
        isLoadingMore: isMore,
      }));
      try {
        const request = buildSearchRequest({ kind, query, filters, cursor, limits });
        const page = await searchMedia(kind, request, attempt.signal);
        if (isWanted()) setState((current) => withPage(current, page, isMore));
      } catch (error) {
        if (!isWanted()) return;
        setState((current) => ({
          ...current,
          isSearching: false,
          isLoadingMore: false,
          failure: describeMediaFailure(t, error),
        }));
        toast.push({ title: t('media.search.failedTitle'), tone: 'danger' });
      }
      onSpent();
    },
    [kindRef, latest, limits, onSpent, t, toast],
  );

  const cancelPending = useCallback(() => {
    latest.cancel();
  }, [latest]);

  return { state, setState, run, cancelPending };
}
