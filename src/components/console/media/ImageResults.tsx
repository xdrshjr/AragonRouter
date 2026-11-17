'use client';

import type { ReactNode } from 'react';
import { ImageIcon, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { cn } from '@/components/ui/cn';
import type { AssetDto } from '@/components/console/capability-types';
import type { ImageGenerationRequest } from '@/components/console/api';
import { AssetCard } from '@/components/console/media/AssetCard';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { FailureAlert } from '@/components/console/media/StudioLayout';
import { useI18n } from '@/i18n/LocaleProvider';

/** One generation request and what came back, kept for the session. */
export interface ImageBatch {
  id: string;
  prompt: string;
  assets: AssetDto[];
  /** Images of the request that did not come back; "retry" asks for exactly this many. */
  failed: number;
  total: number;
  request: ImageGenerationRequest;
}

const GRID_CLASS = 'grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4';

function PendingGrid({ count }: { count: number }): ReactNode {
  const { t } = useI18n();
  return (
    <div role="status" className="space-y-2">
      <p className="flex items-center gap-2 text-xs text-muted">
        <Spinner size={14} label={null} />
        {t('media.image.pending', { count })}
      </p>
      <div className={GRID_CLASS} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div
            key={index}
            className={cn(
              'aspect-square rounded-card border border-border bg-surface-2',
              'motion-safe:animate-pulse',
            )}
          />
        ))}
      </div>
    </div>
  );
}

export interface ImageBatchViewProps {
  batch: ImageBatch;
  now: number;
  actions: AssetActions;
  isBusy: boolean;
  onOpen: (batch: ImageBatch, index: number) => void;
  onRetry: (batch: ImageBatch) => void;
}

/**
 * One batch: how many of the asked-for images exist, the pictures, and - when some failed - a
 * retry for exactly the missing ones. A partial result is a result: the good images stay.
 */
export function ImageBatchView({
  batch,
  now,
  actions,
  isBusy,
  onOpen,
  onRetry,
}: ImageBatchViewProps): ReactNode {
  const { t } = useI18n();
  const isPartial = batch.failed > 0;
  return (
    <section className="space-y-2" aria-label={batch.prompt}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge tone={isPartial ? 'warning' : 'success'} dot>
            {t('media.image.batchReady', { ok: batch.assets.length, total: batch.total })}
          </Badge>
          <p className="truncate text-xs text-muted" title={batch.prompt}>
            {batch.prompt}
          </p>
        </div>
        {isPartial ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={isBusy}
            onClick={() => onRetry(batch)}
            leftIcon={<RotateCcw size={13} aria-hidden="true" />}
          >
            {t('media.image.retryFailed')}
          </Button>
        ) : null}
      </div>
      <div className={GRID_CLASS}>
        {batch.assets.map((asset, index) => (
          <AssetCard
            key={asset.id}
            asset={asset}
            now={now}
            actions={actions}
            onOpen={() => onOpen(batch, index)}
          />
        ))}
      </div>
    </section>
  );
}

export interface ImageResultsProps {
  batches: readonly ImageBatch[];
  /** Images being generated right now, or `null`. */
  pendingCount: number | null;
  failure: string | null;
  now: number;
  actions: AssetActions;
  onOpen: (batch: ImageBatch, index: number) => void;
  onRetry: (batch: ImageBatch) => void;
}

/** The right-hand canvas of the image tab: pending, failure, the batches, or the empty state. */
export function ImageResults({
  batches,
  pendingCount,
  failure,
  now,
  actions,
  onOpen,
  onRetry,
}: ImageResultsProps): ReactNode {
  const { t } = useI18n();
  const hasContent = batches.length > 0 || pendingCount !== null || failure !== null;
  if (!hasContent) {
    return (
      <EmptyState
        icon={<ImageIcon size={18} aria-hidden="true" />}
        title={t('media.image.emptyTitle')}
        description={t('media.image.emptyBody')}
      />
    );
  }
  return (
    <div className="space-y-4">
      {failure !== null ? <FailureAlert message={failure} /> : null}
      {pendingCount !== null ? <PendingGrid count={pendingCount} /> : null}
      {batches.map((batch, index) => (
        <div key={batch.id} className="space-y-2">
          {index === 1 ? <p className="label-caps pt-2">{t('media.image.earlier')}</p> : null}
          <ImageBatchView
            batch={batch}
            now={now}
            actions={actions}
            isBusy={pendingCount !== null}
            onOpen={onOpen}
            onRetry={onRetry}
          />
        </div>
      ))}
    </div>
  );
}
