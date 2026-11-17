'use client';

import { useCallback } from 'react';
import { listAdminMediaAssets } from '@/components/console/api';
import type {
  AssetAdminDto,
  AssetKind,
  AssetPage,
} from '@/components/console/capability-types';
import { useOlderPages } from '@/components/console/capabilities/use-older-pages';
import { useAdminQuery } from '@/components/console/use-admin-query';

const PAGE_SIZE = 25;

export interface AssetFilter {
  kind: AssetKind | '';
  /** Show one owner's assets only (a click on the top-users list). */
  userId: string;
}

/** The site's media assets with total usage: the first page is a query, older ones on demand. */
export function useAssetsFeed(filter: AssetFilter) {
  const loader = useCallback(
    (signal: AbortSignal): Promise<AssetPage> =>
      listAdminMediaAssets(
        { kind: filter.kind || undefined, userId: filter.userId || undefined, limit: PAGE_SIZE },
        signal,
      ),
    [filter.kind, filter.userId],
  );
  const first = useAdminQuery(loader, [filter.kind, filter.userId]);
  const older = useOlderPages<AssetAdminDto>({
    scopeKey: `${filter.kind}|${filter.userId}`,
    firstPage: first.data,
    fetchPage: (cursor, signal) =>
      listAdminMediaAssets(
        {
          kind: filter.kind || undefined,
          userId: filter.userId || undefined,
          limit: PAGE_SIZE,
          cursor,
        },
        signal,
      ),
  });

  return {
    rows: [...(first.data?.data ?? []), ...older.rows],
    usage: first.data?.usage ?? null,
    isLoading: first.loading,
    isFetching: first.fetching,
    error: first.error,
    refresh: first.refresh,
    canLoadMore: older.canLoadMore,
    isLoadingMore: older.isLoadingMore,
    loadMore: older.loadMore,
  };
}
