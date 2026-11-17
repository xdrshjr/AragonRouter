'use client';

import { useCallback, useEffect } from 'react';
import { listCapabilityJobs } from '@/components/console/api';
import type { JobDto, JobPage, JobStatus } from '@/components/console/capability-types';
import { isJobLive } from '@/components/console/capabilities/capability-state';
import { useOlderPages } from '@/components/console/capabilities/use-older-pages';
import { useAdminQuery } from '@/components/console/use-admin-query';

const PAGE_SIZE = 25;
/** Live jobs change under the administrator's eyes, so the table follows them. */
const LIVE_REFRESH_MS = 8000;

/**
 * The site's video jobs, newest first, optionally of one status, paged with a cursor. While
 * any visible job is still queued or running the first page is refetched every few seconds
 * (and never while the tab is hidden); older pages are dropped whenever the first one reloads.
 */
export function useJobsFeed(status: JobStatus | '') {
  const loader = useCallback(
    (signal: AbortSignal): Promise<JobPage> =>
      listCapabilityJobs({ status: status || undefined, limit: PAGE_SIZE }, signal),
    [status],
  );
  const first = useAdminQuery(loader, [status]);
  const older = useOlderPages<JobDto>({
    scopeKey: status,
    firstPage: first.data,
    fetchPage: (cursor, signal) =>
      listCapabilityJobs({ status: status || undefined, limit: PAGE_SIZE, cursor }, signal),
  });

  const rows = [...(first.data?.data ?? []), ...older.rows];
  const hasLiveJobs = rows.some((job) => isJobLive(job.status));
  const { refresh } = first;

  useEffect(() => {
    if (!hasLiveJobs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, LIVE_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [hasLiveJobs, refresh]);

  return {
    rows,
    isLoading: first.loading,
    isFetching: first.fetching,
    error: first.error,
    refresh,
    canLoadMore: older.canLoadMore,
    isLoadingMore: older.isLoadingMore,
    loadMore: older.loadMore,
  };
}
