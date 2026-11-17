'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Film, FolderOpen, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Field } from '@/components/ui/Input';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Select } from '@/components/ui/Select';
import { Tabs } from '@/components/ui/Tabs';
import { listMyMediaAssets, listMyMediaJobs } from '@/components/console/api';
import type {
  AssetDto,
  AssetKind,
  JobDto,
  JobStatus,
} from '@/components/console/capability-types';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { AssetCard } from '@/components/console/media/AssetCard';
import { AssetViewer } from '@/components/console/media/AssetViewer';
import { JobCard } from '@/components/console/media/JobCard';
import { JOB_STATUS_KEYS } from '@/components/console/media/media-copy';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import {
  detachAssetFromJobs,
  indexOfAsset,
  type HandoffTarget,
} from '@/components/console/media/studio-state';
import { useAssetActions } from '@/components/console/media/use-asset-actions';
import { usePagedList, type PagedListState } from '@/components/console/media/use-paged-list';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const ASSET_PAGE_SIZE = 24;
const JOB_PAGE_SIZE = 10;

type KindFilter = AssetKind | 'all';
type StatusFilter = JobStatus | 'all';

const KIND_KEYS: Readonly<Record<KindFilter, MessageKey>> = {
  all: 'media.library.kindAll',
  image: 'media.library.kindImage',
  video: 'media.library.kindVideo',
  audio: 'media.library.kindAudio',
};
const KIND_FILTERS = Object.keys(KIND_KEYS) as KindFilter[];
const JOB_STATUSES = Object.keys(JOB_STATUS_KEYS) as JobStatus[];

interface SectionProps {
  title: string;
  hint: string;
  controls: ReactNode;
  children: ReactNode;
}

function LibrarySection({ title, hint, controls, children }: SectionProps): ReactNode {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-text">{title}</h3>
          <p className="text-xs leading-5 text-muted">{hint}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">{controls}</div>
      </div>
      {children}
    </section>
  );
}

interface ListBodyProps<T extends { id: string }> {
  list: PagedListState<T>;
  empty: ReactNode;
  children: ReactNode;
}

/** Loading, failure, empty and loaded states of one list, with "load more" under the rows. */
function ListBody<T extends { id: string }>({
  list,
  empty,
  children,
}: ListBodyProps<T>): ReactNode {
  const { t } = useI18n();
  if (list.isLoading) return <LoadingBlock label={t('common.state.loading')} />;
  if (list.error !== null && list.items.length === 0) {
    return (
      <ErrorState
        compact
        title={t('media.library.loadFailedTitle')}
        message={describeMediaFailure(t, list.error)}
        action={
          <Button size="sm" variant="secondary" onClick={list.refresh}>
            {t('media.page.retry')}
          </Button>
        }
      />
    );
  }
  if (list.items.length === 0) return empty;
  return (
    <>
      {children}
      {list.hasMore ? (
        <div className="flex justify-center">
          <Button
            size="sm"
            variant="secondary"
            onClick={list.loadMore}
            loading={list.isLoadingMore}
            loadingLabel={t('media.library.loadingMore')}
          >
            {t('media.library.loadMore')}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function AssetKindFilter({
  kind,
  onChange,
}: {
  kind: KindFilter;
  onChange: (kind: KindFilter) => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Tabs
      items={KIND_FILTERS.map((value) => ({ value, label: t(KIND_KEYS[value]) }))}
      value={kind}
      onChange={onChange}
      label={t('media.library.kindLabel')}
    />
  );
}

function JobStatusFilter({
  status,
  onChange,
}: {
  status: StatusFilter;
  onChange: (status: StatusFilter) => void;
}): ReactNode {
  const { t } = useI18n();
  const options = [
    { value: 'all', label: t('media.library.statusAll') },
    ...JOB_STATUSES.map((value) => ({ value, label: t(JOB_STATUS_KEYS[value]) })),
  ];
  return (
    <div className="w-40">
      <Field label={t('media.library.statusLabel')} caps>
        {({ id }) => (
          <Select
            id={id}
            value={status}
            options={options}
            onChange={(event) => onChange(event.target.value as StatusFilter)}
          />
        )}
      </Field>
    </div>
  );
}

function RefreshButton({ onClick, isBusy }: { onClick: () => void; isBusy: boolean }): ReactNode {
  const { t } = useI18n();
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={onClick}
      loading={isBusy}
      loadingLabel={t('media.library.refresh')}
      leftIcon={<RefreshCw size={13} aria-hidden="true" />}
    >
      {t('media.library.refresh')}
    </Button>
  );
}

export interface LibraryTabProps {
  /** Bumped by the Studio whenever something new was saved, so the list reloads. */
  refreshKey: number;
  onHandoff: (target: HandoffTarget, asset: AssetDto) => void;
}

interface AssetGridProps {
  assets: readonly AssetDto[];
  now: number;
  actions: AssetActions;
  /** The picture the viewer shows; an id, because the list under it can grow or shrink. */
  viewerAssetId: string | null;
  onViewerAsset: (id: string | null) => void;
}

/** The asset cards and the viewer that steps through the pictures among them. */
function AssetGrid({
  assets,
  now,
  actions,
  viewerAssetId,
  onViewerAsset,
}: AssetGridProps): ReactNode {
  const images = assets.filter((asset) => asset.kind === 'image');
  return (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {assets.map((asset) => (
          <AssetCard
            key={asset.id}
            asset={asset}
            now={now}
            actions={actions}
            onOpen={(opened) => onViewerAsset(opened.id)}
          />
        ))}
      </div>
      <AssetViewer
        assets={images}
        index={indexOfAsset(images, viewerAssetId)}
        actions={actions}
        onClose={() => onViewerAsset(null)}
        onIndexChange={(index) => onViewerAsset(images[index]?.id ?? null)}
      />
    </>
  );
}

function AssetsSection({ refreshKey, onHandoff }: LibraryTabProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const [kind, setKind] = useState<KindFilter>('all');
  const [viewerAssetId, setViewerAssetId] = useState<string | null>(null);
  const list = usePagedList<AssetDto>(
    (cursor, signal) =>
      listMyMediaAssets(
        { kind: kind === 'all' ? '' : kind, limit: ASSET_PAGE_SIZE, cursor },
        signal,
      ),
    [kind],
    refreshKey,
  );
  const { update } = list;
  const onDeleted = useCallback(
    (asset: AssetDto) => {
      setViewerAssetId((current) => (current === asset.id ? null : current));
      update((current) => current.filter((entry) => entry.id !== asset.id));
    },
    [update],
  );
  const { actions, deleteDialog } = useAssetActions({ onDeleted, onHandoff });
  return (
    <LibrarySection
      title={t('media.library.assetsTitle')}
      hint={t('media.library.assetsHint')}
      controls={
        <>
          <AssetKindFilter kind={kind} onChange={setKind} />
          <RefreshButton onClick={list.refresh} isBusy={list.isLoading} />
        </>
      }
    >
      <ListBody
        list={list}
        empty={
          <EmptyState
            icon={<FolderOpen size={18} aria-hidden="true" />}
            title={t('media.library.assetsEmptyTitle')}
            description={t('media.library.assetsEmptyBody')}
          />
        }
      >
        <AssetGrid
          assets={list.items}
          now={now}
          actions={actions}
          viewerAssetId={viewerAssetId}
          onViewerAsset={setViewerAssetId}
        />
      </ListBody>
      {deleteDialog}
    </LibrarySection>
  );
}

function JobsSection({ refreshKey, onHandoff }: LibraryTabProps): ReactNode {
  const { t } = useI18n();
  const [status, setStatus] = useState<StatusFilter>('all');
  const list = usePagedList<JobDto>(
    (cursor, signal) =>
      listMyMediaJobs(
        { status: status === 'all' ? '' : status, limit: JOB_PAGE_SIZE, cursor },
        signal,
      ),
    [status],
    refreshKey,
  );
  const replaceJob = useCallback(
    (next: JobDto) => {
      list.update((current) => current.map((job) => (job.id === next.id ? next : job)));
    },
    [list],
  );
  const { actions, deleteDialog } = useAssetActions({
    onDeleted: (asset) => list.update((current) => detachAssetFromJobs(current, asset.id)),
    onHandoff,
  });
  return (
    <LibrarySection
      title={t('media.library.jobsTitle')}
      hint={t('media.library.jobsHint')}
      controls={
        <>
          <JobStatusFilter status={status} onChange={setStatus} />
          <RefreshButton onClick={list.refresh} isBusy={list.isLoading} />
        </>
      }
    >
      <ListBody
        list={list}
        empty={
          <EmptyState
            icon={<Film size={18} aria-hidden="true" />}
            title={t('media.library.jobsEmptyTitle')}
            description={t('media.library.jobsEmptyBody')}
          />
        }
      >
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {list.items.map((job) => (
            <JobCard key={job.id} job={job} onJobChange={replaceJob} actions={actions} />
          ))}
        </div>
      </ListBody>
      {deleteDialog}
    </LibrarySection>
  );
}

/**
 * My assets: everything the member made or saved (type filter, delete, the expiry countdown) and
 * their recent video jobs (status filter, live progress for the running ones). The data comes
 * from `/api/me/media/*`, which only ever returns the caller's own rows.
 */
export function LibraryTab({ refreshKey, onHandoff }: LibraryTabProps): ReactNode {
  return (
    <div className="space-y-8">
      <AssetsSection refreshKey={refreshKey} onHandoff={onHandoff} />
      <JobsSection refreshKey={refreshKey} onHandoff={onHandoff} />
    </div>
  );
}
