'use client';

import type { ReactNode } from 'react';
import { Spinner } from '@/components/ui/Spinner';
import type {
  CapabilityId,
  LiveTestResultDto,
} from '@/components/console/capability-types';
import { mediaAssetUrl } from '@/components/console/api';
import {
  describePreviewItems,
  formatElapsed,
  jobElapsedMs,
  type PreviewItem,
} from '@/components/console/capabilities/capability-state';
import {
  JOB_PHASE_KEYS,
  JOB_STATUS_KEYS,
  jobErrorKey,
} from '@/components/console/capabilities/capability-copy';
import { useJobWatch } from '@/components/console/capabilities/use-job-watch';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

type Preview = NonNullable<LiveTestResultDto['preview']>;

function VideoJobPreview({ jobId }: { jobId: string }): ReactNode {
  const { t } = useI18n();
  const now = useNow(1000);
  const { job, hasFailed } = useJobWatch(jobId);
  if (job === null) {
    return (
      <p role="status" className="flex items-center gap-2 text-xs text-muted">
        <Spinner size={12} label={null} />
        {t(hasFailed ? 'capability.live.pollFailed' : 'capability.live.waitingJob')}
      </p>
    );
  }
  if (job.asset !== null && job.status === 'succeeded') {
    return (
      <video
        controls
        preload="metadata"
        src={job.asset.url}
        className="max-h-64 w-full rounded-md border border-border bg-surface-2"
      />
    );
  }
  const errorKey = job.error ? jobErrorKey(job.error.code) : null;
  return (
    <div role="status" aria-live="polite" className="space-y-1 text-xs leading-5 text-muted">
      <p className="flex items-center gap-2">
        {job.status === 'queued' || job.status === 'running' ? (
          <Spinner size={12} label={null} />
        ) : null}
        <span className="font-medium text-text">{t(JOB_STATUS_KEYS[job.status])}</span>
        {job.phase !== null ? <span>{t(JOB_PHASE_KEYS[job.phase])}</span> : null}
        <span className="tabular">{formatElapsed(jobElapsedMs(job, now))}</span>
      </p>
      {errorKey !== null ? <p className="text-danger">{t(errorKey)}</p> : null}
    </div>
  );
}

interface HitProps {
  item: PreviewItem;
  capabilityId: CapabilityId;
}

function SearchHit({ item, capabilityId }: HitProps): ReactNode {
  const { t } = useI18n();
  if (capabilityId === 'audio_search' && item.previewUrl) {
    return (
      <audio
        controls
        preload="none"
        src={item.previewUrl}
        aria-label={t('capability.live.previewAudio', { name: item.title })}
        className="w-full"
      />
    );
  }
  if (capabilityId === 'video_search' && item.previewUrl) {
    return (
      <video
        controls
        preload="none"
        poster={item.thumbUrl ?? undefined}
        src={item.previewUrl}
        className="aspect-video w-full rounded-md border border-border object-cover"
      />
    );
  }
  if (item.thumbUrl === null) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- an upstream CDN thumbnail
    <img
      src={item.thumbUrl}
      alt={item.title}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="aspect-video w-full rounded-md border border-border object-cover"
    />
  );
}

interface SearchItemsPreviewProps {
  items: NonNullable<Preview['items']>;
  capabilityId: CapabilityId;
}

function SearchItemsPreview({ items, capabilityId }: SearchItemsPreviewProps): ReactNode {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {describePreviewItems(items).map((item) => (
        <li key={item.id} className="min-w-0 space-y-1">
          <SearchHit item={item} capabilityId={capabilityId} />
          <p className="truncate text-[11px] leading-4 text-muted" title={item.title}>
            {item.title}
          </p>
        </li>
      ))}
    </ul>
  );
}

export interface LivePreviewProps {
  preview: Preview;
  capabilityId: CapabilityId;
}

/**
 * The product of a successful live test, shown where it was made: an image directly, speech
 * in an inline player, a video once its job completes (polled), and the first three hits of a
 * search as thumbnails or previews. The bytes come from the same-origin asset URL, which the
 * session cookie authorises.
 */
export function LivePreview({ preview, capabilityId }: LivePreviewProps): ReactNode {
  const { t } = useI18n();
  if (preview.assetId !== undefined) {
    const url = mediaAssetUrl(preview.assetId);
    return capabilityId === 'tts' ? (
      <audio
        controls
        src={url}
        aria-label={t('capability.live.previewSpeech')}
        className="w-full"
      />
    ) : (
      // eslint-disable-next-line @next/next/no-img-element -- same-origin, cookie-authorised
      <img
        src={url}
        alt={t('capability.live.previewImage')}
        className="max-h-64 rounded-md border border-border"
      />
    );
  }
  if (preview.jobId !== undefined) return <VideoJobPreview jobId={preview.jobId} />;
  if (preview.items !== undefined) {
    return <SearchItemsPreview items={preview.items} capabilityId={capabilityId} />;
  }
  return null;
}
