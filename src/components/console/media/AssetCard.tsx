'use client';

import type { ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import type { AssetDto } from '@/components/console/capability-types';
import {
  AssetActionBar,
  type AssetActions,
} from '@/components/console/media/AssetActionBar';
import {
  describeExpiry,
  formatBytes,
  formatElapsed,
  isExpiringSoon,
  type ExpiryView,
} from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

const EXPIRY_KEYS: Readonly<Record<Exclude<ExpiryView['kind'], 'never'>, MessageKey>> = {
  days: 'media.asset.expiresDays',
  hours: 'media.asset.expiresHours',
  minutes: 'media.asset.expiresMinutes',
  soon: 'media.asset.expiresSoon',
  expired: 'media.asset.expired',
};

/** The countdown sentence of an asset: `Expires in 3 d`, `Expired`, or `Kept`. */
export function expiryText(t: Translate, expiresAt: number | null, now: number): string {
  const view = describeExpiry(expiresAt, now);
  if (view.kind === 'never') return t('media.asset.kept');
  return t(EXPIRY_KEYS[view.kind], { count: view.value });
}

export interface AssetCardProps {
  asset: AssetDto;
  /** The caller's clock (`useNow`), so the countdown is not read during render. */
  now: number;
  actions: AssetActions;
  /** Opens the viewer; offered for pictures only. */
  onOpen?: (asset: AssetDto) => void;
}

function assetName(t: Translate, asset: AssetDto): string {
  return asset.title ?? t('media.asset.untitled');
}

interface PreviewProps {
  asset: AssetDto;
  name: string;
  onOpen?: (asset: AssetDto) => void;
}

/** The picture, the player or the audio bar of one asset - always the same-origin URL. */
function AssetPreview({ asset, name, onOpen }: PreviewProps): ReactNode {
  const { t } = useI18n();
  if (asset.kind === 'video') {
    return <video src={asset.url} controls preload="metadata" className="w-full bg-black" />;
  }
  if (asset.kind === 'audio') {
    return (
      <div className="p-3">
        <audio src={asset.url} controls preload="none" className="w-full" aria-label={name} />
      </div>
    );
  }
  const ratio =
    asset.width !== null && asset.height !== null && asset.width > 0 && asset.height > 0
      ? `${asset.width} / ${asset.height}`
      : '1 / 1';
  return (
    <button
      type="button"
      onClick={() => onOpen?.(asset)}
      aria-label={`${t('media.asset.open')}: ${name}`}
      className={cn(
        'group relative block w-full overflow-hidden bg-surface-2',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
        'focus-visible:outline-brand',
      )}
      style={{ aspectRatio: ratio }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={asset.url} alt={name} loading="lazy" className="h-full w-full object-cover" />
      <span
        aria-hidden="true"
        className={cn(
          'absolute right-2 top-2 rounded bg-black/55 p-1 text-white opacity-0',
          'transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100',
        )}
      >
        <Maximize2 size={12} />
      </span>
    </button>
  );
}

function assetFacts(asset: AssetDto): string {
  const facts = [formatBytes(asset.bytes)];
  if (asset.width !== null && asset.height !== null) facts.push(`${asset.width}x${asset.height}`);
  if (asset.durationMs !== null) facts.push(formatElapsed(asset.durationMs));
  return facts.join(' · ');
}

/**
 * One asset in a grid: its preview, its size and expiry, and the actions the caller allows.
 * The expiry turns amber inside the last day and says so in words, so nobody loses a file to a
 * countdown they could not read.
 */
export function AssetCard({ asset, now, actions, onOpen }: AssetCardProps): ReactNode {
  const { t } = useI18n();
  const name = assetName(t, asset);
  const soon = isExpiringSoon(asset.expiresAt, now);
  return (
    <article
      aria-label={name}
      className="min-w-0 overflow-hidden rounded-card border border-border bg-surface"
    >
      <AssetPreview asset={asset} name={name} onOpen={onOpen} />
      <div className="space-y-1.5 px-2.5 py-2">
        <p className="truncate text-xs font-medium text-text" title={name}>
          {name}
        </p>
        <p className="tabular text-[11px] leading-4 text-muted">{assetFacts(asset)}</p>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <Badge tone={soon ? 'warning' : 'neutral'} size="sm">
            {expiryText(t, asset.expiresAt, now)}
          </Badge>
          <AssetActionBar asset={asset} actions={actions} />
        </div>
      </div>
    </article>
  );
}
