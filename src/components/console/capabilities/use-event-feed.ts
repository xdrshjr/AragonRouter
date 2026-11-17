'use client';

import { useCallback } from 'react';
import { listCapabilityActivity, listCapabilityEvents } from '@/components/console/api';
import type { EventPage } from '@/components/console/capability-types';
import {
  activitySourceKey,
  type ActivitySource,
} from '@/components/console/capabilities/capability-state';
import { useOlderPages } from '@/components/console/capabilities/use-older-pages';
import { useAdminQuery } from '@/components/console/use-admin-query';

const PAGE_SIZE = 30;

interface PageQuery {
  kind: string;
  cursor?: string;
}

/** One request to whichever endpoint the source names; both answer the same page shape. */
function fetchEventPage(
  source: ActivitySource,
  query: PageQuery,
  signal: AbortSignal,
): Promise<EventPage> {
  const common = { limit: PAGE_SIZE, kind: query.kind || undefined, cursor: query.cursor };
  if (source.endpoint === 'provider') {
    return listCapabilityEvents(source.providerId, common, signal);
  }
  return listCapabilityActivity(
    source.capabilityId,
    {
      ...common,
      providerId: source.providerId,
      isCapabilityLevelOnly: source.isCapabilityLevelOnly,
    },
    signal,
  );
}

/**
 * The activity timeline of an upstream or of a whole capability: one request per page and
 * one cursor, whichever it is. Older pages are dropped, and a page still in flight is
 * discarded, whenever the source or the kind filter changes (`useOlderPages`).
 */
export function useEventFeed(source: ActivitySource, kind: string) {
  const sourceKey = activitySourceKey(source);
  const loader = useCallback(
    (signal: AbortSignal) => fetchEventPage(source, { kind }, signal),
    // `source` is read through its key so a new object describing the same timeline is no change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sourceKey, kind],
  );
  const first = useAdminQuery(loader, [sourceKey, kind]);
  const older = useOlderPages({
    scopeKey: `${sourceKey}|${kind}`,
    firstPage: first.data,
    fetchPage: (cursor, signal) => fetchEventPage(source, { kind, cursor }, signal),
  });
  return {
    events: [...(first.data?.data ?? []), ...older.rows],
    isLoading: first.loading,
    error: first.error,
    refresh: first.refresh,
    canLoadMore: older.canLoadMore,
    isLoadingMore: older.isLoadingMore,
    loadMore: older.loadMore,
  };
}
