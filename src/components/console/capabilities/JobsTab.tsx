'use client';

import { useState, type ReactNode } from 'react';
import { Film, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { cancelCapabilityJob } from '@/components/console/api';
import type { JobDto, JobStatus } from '@/components/console/capability-types';
import { JOB_STATUSES } from '@/components/console/capability-types';
import {
  JOB_STATUS_KEYS,
  describeFailure,
} from '@/components/console/capabilities/capability-copy';
import {
  CancelJobDialog,
  JobPreviewDialog,
  JobsTable,
} from '@/components/console/capabilities/JobsParts';
import { LoadMoreButton } from '@/components/console/capabilities/LoadMoreButton';
import { useJobsFeed } from '@/components/console/capabilities/use-jobs-feed';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

type Feed = ReturnType<typeof useJobsFeed>;

/** The job being cancelled, the call, and its failure shown inside the confirmation dialog. */
function useJobCancel(onCancelled: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [target, setTarget] = useState<JobDto | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    if (target === null) return;
    setIsCancelling(true);
    setFailure(null);
    try {
      await cancelCapabilityJob(target.id);
      toast.push({
        title: t('capability.jobs.cancelled'),
        description: t('capability.jobs.cancelledBody'),
        tone: 'warning',
      });
      setTarget(null);
      onCancelled();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.jobs.cancelFailed'));
    } finally {
      setIsCancelling(false);
    }
  }

  const ask = (job: JobDto): void => {
    setFailure(null);
    setTarget(job);
  };
  return { target, setTarget, isCancelling, failure, confirm, ask };
}

/** Loading, failure, empty (with what makes jobs appear) or the table of jobs. */
function JobsBody({
  feed,
  onPreview,
  onCancel,
}: {
  feed: Feed;
  onPreview: (job: JobDto) => void;
  onCancel: (job: JobDto) => void;
}): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const isNarrow = useCardLayout();
  if (feed.isLoading) return <LoadingBlock label={t('capability.jobs.loading')} />;
  if (feed.error !== null) {
    return (
      <ErrorState
        title={t('capability.jobs.loadFailed')}
        message={describeFailure(t, feed.error, 'capability.error.load')}
        action={
          <Button size="sm" variant="secondary" onClick={feed.refresh}>
            {t('capability.error.retry')}
          </Button>
        }
      />
    );
  }
  if (feed.rows.length === 0) {
    return (
      <EmptyState
        icon={<Film size={18} />}
        title={t('capability.jobs.emptyTitle')}
        description={t('capability.jobs.emptyBody')}
      />
    );
  }
  return (
    <JobsTable
      jobs={feed.rows}
      now={now}
      narrow={isNarrow}
      onPreview={onPreview}
      onCancel={onCancel}
    />
  );
}

interface ToolbarProps {
  status: JobStatus | '';
  onStatusChange: (status: JobStatus | '') => void;
  isFetching: boolean;
  onRefresh: () => void;
}

/** The status filter and the refresh button. */
function JobsToolbar({ status, onStatusChange, isFetching, onRefresh }: ToolbarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="w-48">
        <Select
          aria-label={t('capability.jobs.filter')}
          value={status}
          options={[
            { value: '', label: t('capability.jobs.filterAll') },
            ...JOB_STATUSES.map((value) => ({ value, label: t(JOB_STATUS_KEYS[value]) })),
          ]}
          onChange={(event) => {
            onStatusChange(event.target.value as JobStatus | '');
          }}
        />
      </div>
      <Button
        size="sm"
        variant="secondary"
        loading={isFetching}
        loadingLabel={t('common.state.loading')}
        leftIcon={<RefreshCw size={13} aria-hidden="true" />}
        onClick={onRefresh}
      >
        {t('capability.jobs.refresh')}
      </Button>
    </div>
  );
}

/**
 * The jobs tab: every video job of the site with its status, owner, model, time taken and
 * error, newest first. A live job can be cancelled, and the dialog says what that does and
 * does not do (the upstream keeps running and billing); a finished one can be played.
 */
export function JobsTab(): ReactNode {
  const { t } = useI18n();
  const [status, setStatus] = useState<JobStatus | ''>('');
  const feed = useJobsFeed(status);
  const cancel = useJobCancel(feed.refresh);
  const [previewTarget, setPreviewTarget] = useState<JobDto | null>(null);

  return (
    <div className="space-y-4">
      <JobsToolbar
        status={status}
        onStatusChange={setStatus}
        isFetching={feed.isFetching}
        onRefresh={feed.refresh}
      />
      <div className="overflow-hidden rounded-card border border-border bg-surface">
        <JobsBody feed={feed} onPreview={setPreviewTarget} onCancel={cancel.ask} />
      </div>
      <LoadMoreButton
        isAvailable={feed.canLoadMore}
        isLoading={feed.isLoadingMore}
        onLoad={() => {
          void feed.loadMore();
        }}
      />
      <CancelJobDialog
        job={cancel.target}
        isBusy={cancel.isCancelling}
        error={cancel.failure}
        onConfirm={() => {
          void cancel.confirm();
        }}
        onCancel={() => {
          cancel.setTarget(null);
        }}
      />
      <JobPreviewDialog
        job={previewTarget}
        onClose={() => {
          setPreviewTarget(null);
        }}
      />
    </div>
  );
}
