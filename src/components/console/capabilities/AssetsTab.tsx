'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Eraser, ImageOff, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { deleteAdminMediaAsset } from '@/components/console/api';
import type {
  AssetAdminDto,
  AssetKind,
  PurgeReportDto,
} from '@/components/console/capability-types';
import {
  ASSET_KIND_KEYS,
  describeFailure,
} from '@/components/console/capabilities/capability-copy';
import {
  AssetsTable,
  DeleteAssetDialog,
  PurgeDialog,
  UsagePanel,
} from '@/components/console/capabilities/AssetsParts';
import { LoadMoreButton } from '@/components/console/capabilities/LoadMoreButton';
import { useAssetsFeed } from '@/components/console/capabilities/use-assets-feed';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

const KINDS: readonly AssetKind[] = ['image', 'video', 'audio'];

type Feed = ReturnType<typeof useAssetsFeed>;

/** What follows a real purge: a toast with the number of cleared assets, then a refetch. */
function usePurgedNotice(refresh: () => void): (report: PurgeReportDto) => void {
  const { t } = useI18n();
  const toast = useToast();
  return useCallback(
    (report) => {
      const title = t('capability.assets.purged', { rows: report.rowsRemoved });
      toast.push({ title, tone: 'success' });
      refresh();
    },
    [refresh, t, toast],
  );
}

/** The asset being deleted, the call, and its failure shown inside the confirmation dialog. */
function useAssetDelete(onDeleted: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [target, setTarget] = useState<AssetAdminDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    if (target === null) return;
    setIsDeleting(true);
    setFailure(null);
    try {
      await deleteAdminMediaAsset(target.id);
      toast.push({ title: t('capability.assets.deleted'), tone: 'success' });
      setTarget(null);
      onDeleted();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.assets.deleteFailed'));
    } finally {
      setIsDeleting(false);
    }
  }

  const ask = (asset: AssetAdminDto): void => {
    setFailure(null);
    setTarget(asset);
  };
  return { target, setTarget, isDeleting, failure, confirm, ask };
}

interface ToolbarProps {
  kind: AssetKind | '';
  onKindChange: (kind: AssetKind | '') => void;
  hasUserFilter: boolean;
  onClearUser: () => void;
  isFetching: boolean;
  onRefresh: () => void;
  onPurge: () => void;
}

/** The type filter, the active owner filter, refresh and "clear expired". */
function AssetsToolbar(props: ToolbarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-44">
          <Select
            aria-label={t('capability.assets.filterKind')}
            value={props.kind}
            options={[
              { value: '', label: t('capability.assets.filterAll') },
              ...KINDS.map((value) => ({ value, label: t(ASSET_KIND_KEYS[value]) })),
            ]}
            onChange={(event) => {
              props.onKindChange(event.target.value as AssetKind | '');
            }}
          />
        </div>
        {props.hasUserFilter ? (
          <Button
            size="sm"
            variant="secondary"
            rightIcon={<X size={12} aria-hidden="true" />}
            onClick={props.onClearUser}
          >
            {t('capability.assets.clearUser')}
          </Button>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          loading={props.isFetching}
          loadingLabel={t('common.state.loading')}
          leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          onClick={props.onRefresh}
        >
          {t('capability.jobs.refresh')}
        </Button>
        <Button
          size="sm"
          variant="danger"
          leftIcon={<Eraser size={13} aria-hidden="true" />}
          onClick={props.onPurge}
        >
          {t('capability.assets.purge')}
        </Button>
      </div>
    </div>
  );
}

/** Loading, failure, empty (with what fills the library) or the asset table. */
interface BodyProps {
  feed: Feed;
  onDelete: (asset: AssetAdminDto) => void;
}

function AssetsBody({ feed, onDelete }: BodyProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const isNarrow = useCardLayout();
  if (feed.isLoading) return <LoadingBlock label={t('capability.assets.loading')} />;
  if (feed.error !== null) {
    return (
      <ErrorState
        title={t('capability.assets.loadFailed')}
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
        icon={<ImageOff size={18} />}
        title={t('capability.assets.emptyTitle')}
        description={t('capability.assets.emptyBody')}
      />
    );
  }
  return <AssetsTable assets={feed.rows} now={now} narrow={isNarrow} onDelete={onDelete} />;
}

/**
 * The assets tab: how much storage the site uses and who uses most of it, every asset with
 * its owner, origin and expiry, single deletes and "clear expired" (dry run first, so the
 * numbers are on screen before anything is removed). Clicking a top user filters the table to
 * them, which is how a heavy user is found and cleaned up.
 */
export function AssetsTab(): ReactNode {
  const { t } = useI18n();
  const [kind, setKind] = useState<AssetKind | ''>('');
  const [userId, setUserId] = useState('');
  const [isPurging, setIsPurging] = useState(false);
  const feed = useAssetsFeed({ kind, userId });
  const removal = useAssetDelete(feed.refresh);
  const onPurged = usePurgedNotice(feed.refresh);

  return (
    <div className="space-y-4">
      <UsagePanel usage={feed.usage} activeUserId={userId} onPickUser={setUserId} />
      <AssetsToolbar
        kind={kind}
        onKindChange={setKind}
        hasUserFilter={userId !== ''}
        onClearUser={() => {
          setUserId('');
        }}
        isFetching={feed.isFetching}
        onRefresh={feed.refresh}
        onPurge={() => {
          setIsPurging(true);
        }}
      />
      <div className="overflow-hidden rounded-card border border-border bg-surface">
        <AssetsBody feed={feed} onDelete={removal.ask} />
      </div>
      <LoadMoreButton
        isAvailable={feed.canLoadMore}
        isLoading={feed.isLoadingMore}
        onLoad={() => {
          void feed.loadMore();
        }}
      />
      <DeleteAssetDialog
        asset={removal.target}
        isBusy={removal.isDeleting}
        error={removal.failure}
        onConfirm={() => {
          void removal.confirm();
        }}
        onCancel={() => {
          removal.setTarget(null);
        }}
      />
      <PurgeDialog
        open={isPurging}
        onClose={() => {
          setIsPurging(false);
        }}
        onPurged={onPurged}
      />
    </div>
  );
}
