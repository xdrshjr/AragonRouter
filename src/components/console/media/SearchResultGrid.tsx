'use client';

import { useState, type ReactNode } from 'react';
import { BookmarkCheck, BookmarkPlus, ExternalLink, Play } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { cn } from '@/components/ui/cn';
import type { SearchItemDto, SearchKind } from '@/components/console/api';
import type { Attribution } from '@/components/console/capability-types';
import { saveKeyOf, type SaveState } from '@/components/console/media/save-states';
import {
  SEARCH_CAPABILITY,
  formatElapsed,
  itemAspectRatio,
  safeHttpUrl,
} from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';

export type { SaveState };

const CARD_CLASS = 'overflow-hidden rounded-card border border-border bg-surface';

/** True when the member asked the system for less motion: no hover autoplay then. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface SaveButtonProps {
  state: SaveState | undefined;
  onSave: () => void;
  disabled?: boolean;
}

/** "Save to my assets" with its three states: idle, saving, saved. */
export function SaveButton({ state, onSave, disabled = false }: SaveButtonProps): ReactNode {
  const { t } = useI18n();
  if (state === 'saved') {
    return (
      <span className="inline-flex h-8 items-center gap-1.5 px-2 text-xs font-medium text-brand">
        <BookmarkCheck size={13} aria-hidden="true" />
        {t('media.search.saved')}
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={disabled}
      loading={state === 'saving'}
      loadingLabel={t('media.search.saving')}
      onClick={onSave}
      leftIcon={<BookmarkPlus size={13} aria-hidden="true" />}
    >
      {t('media.search.save')}
    </Button>
  );
}

interface ResultCardProps {
  item: SearchItemDto;
  saveState: SaveState | undefined;
  onSave: (item: SearchItemDto) => void;
}

function AuthorLine({ item }: { item: SearchItemDto }): ReactNode {
  const { t } = useI18n();
  if (item.authorName === null) return null;
  const pageUrl = safeHttpUrl(item.pageUrl);
  const text = t('media.search.byAuthor', { author: item.authorName });
  if (pageUrl === null) return <span className="truncate">{text}</span>;
  return (
    <a
      href={pageUrl}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={t('media.search.openSource')}
      className="inline-flex min-w-0 items-center gap-1 truncate hover:underline"
    >
      <span className="truncate">{text}</span>
      <ExternalLink size={10} aria-hidden="true" className="shrink-0" />
    </a>
  );
}

/** A photo in the masonry: the picture at its own proportion, its author and the save button. */
function ImageResultCard({ item, saveState, onSave }: ResultCardProps): ReactNode {
  const { t } = useI18n();
  const source = safeHttpUrl(item.thumbUrl ?? item.previewUrl);
  const ratio = itemAspectRatio(item);
  return (
    <figure className={cn(CARD_CLASS, 'mb-2 break-inside-avoid')}>
      {source === null ? (
        <p className="p-6 text-center text-xs text-muted">{t('media.search.noPreview')}</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={source}
          alt={item.description ?? t('media.search.resultImageAlt')}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="w-full bg-surface-2 object-cover"
          style={ratio === null ? undefined : { aspectRatio: String(ratio) }}
        />
      )}
      <figcaption className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5">
        <span className="min-w-0 text-[11px] leading-4 text-muted">
          <AuthorLine item={item} />
        </span>
        <SaveButton state={saveState} onSave={() => onSave(item)} />
      </figcaption>
    </figure>
  );
}

interface ClipFrameProps {
  item: SearchItemDto;
  isPreviewing: boolean;
  onToggle: () => void;
}

/** The 16:9 frame of a clip: poster or muted preview, the play button and the length. */
function ClipFrame({ item, isPreviewing, onToggle }: ClipFrameProps): ReactNode {
  const { t } = useI18n();
  const poster = safeHttpUrl(item.thumbUrl);
  const preview = safeHttpUrl(item.previewUrl);
  return (
    <div className="relative aspect-video bg-black">
      {isPreviewing && preview !== null ? (
        <video
          src={preview}
          poster={poster ?? undefined}
          autoPlay
          muted
          loop
          playsInline
          preload="none"
          className="h-full w-full object-cover"
        />
      ) : null}
      {!isPreviewing && poster !== null ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt={item.description ?? t('media.search.resultImageAlt')}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : null}
      {preview !== null ? (
        <button
          type="button"
          aria-pressed={isPreviewing}
          aria-label={t('media.search.playPreview')}
          title={t('media.search.playPreview')}
          onClick={onToggle}
          className={cn(
            'absolute bottom-2 left-2 rounded-full bg-black/60 p-1.5 text-white',
            'hover:bg-black/80 focus-visible:outline focus-visible:outline-2',
            'focus-visible:outline-brand',
          )}
        >
          <Play size={12} aria-hidden="true" />
        </button>
      ) : null}
      {item.durationMs !== null ? (
        <span
          className={cn(
            'tabular absolute bottom-2 right-2 rounded bg-black/60 px-1',
            'text-[11px] text-white',
          )}
        >
          {formatElapsed(item.durationMs)}
        </span>
      ) : null}
    </div>
  );
}

/** A clip: a thumbnail that plays a muted preview on hover, focus or the play button. */
function VideoResultCard({ item, saveState, onSave }: ResultCardProps): ReactNode {
  const [isPreviewing, setIsPreviewing] = useState(false);
  const canPreview = safeHttpUrl(item.previewUrl) !== null;
  return (
    <figure
      className={CARD_CLASS}
      onMouseEnter={() => {
        if (canPreview && !prefersReducedMotion()) setIsPreviewing(true);
      }}
      onMouseLeave={() => setIsPreviewing(false)}
    >
      <ClipFrame
        item={item}
        isPreviewing={isPreviewing}
        onToggle={() => setIsPreviewing((current) => !current)}
      />
      <figcaption className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5">
        <span className="min-w-0 text-[11px] leading-4 text-muted">
          <AuthorLine item={item} />
        </span>
        <SaveButton state={saveState} onSave={() => onSave(item)} />
      </figcaption>
    </figure>
  );
}

/** A sound: name, length and tags, a waveform when there is one, an inline player. */
function SoundResultRow({ item, saveState, onSave }: ResultCardProps): ReactNode {
  const { t } = useI18n();
  const preview = safeHttpUrl(item.previewUrl);
  const waveform = safeHttpUrl(item.waveformUrl);
  return (
    <li className="space-y-2 rounded-card border border-border bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text" title={item.title ?? undefined}>
            {item.title ?? item.id}
          </p>
          <p className="flex flex-wrap items-center gap-x-2 text-[11px] leading-4 text-muted">
            {item.durationMs !== null ? (
              <span className="tabular">{formatElapsed(item.durationMs)}</span>
            ) : null}
            <AuthorLine item={item} />
            {item.license !== null ? (
              <span>{t('media.search.license', { license: item.license })}</span>
            ) : null}
          </p>
        </div>
        <SaveButton state={saveState} onSave={() => onSave(item)} />
      </div>
      {waveform !== null ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={waveform}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-10 w-full rounded bg-surface-2 object-cover"
        />
      ) : null}
      {preview !== null ? (
        <audio
          src={preview}
          controls
          preload="none"
          aria-label={item.title ?? item.id}
          className="w-full"
        />
      ) : null}
      <p className="text-[11px] leading-4 text-muted">{t('media.search.previewQuality')}</p>
      {item.tags.length > 0 ? (
        <p className="truncate text-[11px] leading-4 text-muted">
          {item.tags.slice(0, 6).join(', ')}
        </p>
      ) : null}
    </li>
  );
}

export interface AttributionFooterProps {
  attribution: Attribution | null;
}

/**
 * The catalogue's required credit line. It is part of the results, not decoration: it always
 * renders, and its link only when it is a plain `http(s)` address (a `javascript:` or `data:`
 * link from a bad payload becomes text). Only the sentence and the link are shown - the
 * attribution's source tag is bookkeeping, not copy.
 */
export function AttributionFooter({ attribution }: AttributionFooterProps): ReactNode {
  const { t } = useI18n();
  const text = attribution !== null && attribution.text.trim().length > 0
    ? attribution.text
    : t('media.search.attributionFallback');
  const link = safeHttpUrl(attribution?.url);
  return (
    <footer
      aria-label={t('media.search.attributionLabel')}
      className={cn(
        'mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3',
        'text-[11px] leading-4 text-muted',
      )}
    >
      <span className="label-caps">{t('media.search.attributionLabel')}</span>
      <span>{text}</span>
      {link === null ? null : (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-center gap-1 text-brand hover:underline"
        >
          {t('media.search.attributionLink')}
          <ExternalLink size={10} aria-hidden="true" />
        </a>
      )}
    </footer>
  );
}

export interface SearchResultGridProps {
  kind: SearchKind;
  items: readonly SearchItemDto[];
  attribution: Attribution | null;
  /** By `saveKeyOf(capability of the kind, result id)`. */
  saveStates: Readonly<Record<string, SaveState>>;
  onSave: (item: SearchItemDto) => void;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
}

/** Masonry for photos, hover-preview cards for clips, audio rows for sounds - then the credit. */
export function SearchResultGrid({
  kind,
  items,
  attribution,
  saveStates,
  onSave,
  hasMore,
  isLoadingMore,
  onLoadMore,
}: SearchResultGridProps): ReactNode {
  const { t } = useI18n();
  const cardProps = (item: SearchItemDto): ResultCardProps => ({
    item,
    saveState: saveStates[saveKeyOf(SEARCH_CAPABILITY[kind], item.id)],
    onSave,
  });
  return (
    <div>
      {kind === 'images' ? (
        <div className="columns-2 gap-2 sm:columns-3 xl:columns-4">
          {items.map((item) => (
            <ImageResultCard key={item.id} {...cardProps(item)} />
          ))}
        </div>
      ) : null}
      {kind === 'videos' ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <VideoResultCard key={item.id} {...cardProps(item)} />
          ))}
        </div>
      ) : null}
      {kind === 'sounds' ? (
        <ul className="space-y-2">
          {items.map((item) => (
            <SoundResultRow key={item.id} {...cardProps(item)} />
          ))}
        </ul>
      ) : null}
      {hasMore ? (
        <div className="mt-3 flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            onClick={onLoadMore}
            loading={isLoadingMore}
            loadingLabel={t('media.search.loadingMore')}
          >
            {t('media.search.loadMore')}
          </Button>
        </div>
      ) : null}
      <AttributionFooter attribution={attribution} />
    </div>
  );
}

/** A small inline spinner line for "searching". */
export function SearchingLine({ label }: { label: string }): ReactNode {
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-muted">
      <Spinner size={14} label={null} />
      {label}
    </p>
  );
}
