'use client';

import type { ReactNode } from 'react';
import { Activity } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import type { ActivitySource } from '@/components/console/capabilities/capability-state';
import { EventList } from '@/components/console/capabilities/EventList';
import { useEventFeed } from '@/components/console/capabilities/use-event-feed';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ActivityTimelineProps {
  /** The timeline to read: one upstream's, or a whole capability's. */
  source: ActivitySource;
  /** An event kind to filter by; empty shows every kind. */
  kind: string;
  /** Names for the upstream badge of a capability timeline; omitted for a single upstream. */
  providerNames?: ReadonlyMap<string, string>;
}

/** The loaded, failed, empty and paged states of an event timeline. */
export function ActivityTimeline({
  source,
  kind,
  providerNames,
}: ActivityTimelineProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const feed = useEventFeed(source, kind);
  if (feed.isLoading) return <LoadingBlock label={t('capability.activity.loading')} />;
  if (feed.error !== null) {
    return (
      <ErrorState
        compact
        title={t('capability.activity.loadFailed')}
        message={describeFailure(t, feed.error, 'capability.error.load')}
        action={
          <Button size="sm" variant="secondary" onClick={feed.refresh}>
            {t('capability.error.retry')}
          </Button>
        }
      />
    );
  }
  if (feed.events.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Activity size={18} />}
        title={t('capability.activity.emptyTitle')}
        description={t('capability.activity.emptyBody')}
      />
    );
  }
  return (
    <div className="space-y-3">
      <EventList events={feed.events} now={now} providerNames={providerNames} />
      {feed.canLoadMore ? (
        <Button
          size="sm"
          variant="secondary"
          loading={feed.isLoadingMore}
          loadingLabel={t('common.state.loading')}
          onClick={() => {
            void feed.loadMore();
          }}
        >
          {t('capability.activity.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
