'use client';

import type { ReactNode } from 'react';
import { Download, ImagePlus, Link2, SkipBack, SkipForward, Trash2 } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { copyText } from '@/components/ui/CopyButton';
import type { AssetDto } from '@/components/console/capability-types';
import { absoluteAssetUrl, assetFileName } from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a member may do with an asset; an action left out is simply not offered. */
export interface AssetActions {
  onDelete?: (asset: AssetDto) => void;
  onUseAsReference?: (asset: AssetDto) => void;
  onUseAsFirstFrame?: (asset: AssetDto) => void;
  onUseAsLastFrame?: (asset: AssetDto) => void;
  /** Called with the outcome of "copy link" so the caller can toast it. */
  onCopied?: (isCopied: boolean) => void;
}

const BUTTON_CLASS = cn(
  'inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-muted',
  'transition-colors duration-150 ease-console hover:bg-surface-2 hover:text-text',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
);

interface IconActionProps {
  label: string;
  onClick: () => void;
  children: ReactNode;
  tone?: 'default' | 'danger';
}

function IconAction({ label, onClick, children, tone = 'default' }: IconActionProps): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(BUTTON_CLASS, tone === 'danger' && 'hover:text-[color:var(--danger-text)]')}
    >
      {children}
    </button>
  );
}

export interface AssetActionBarProps {
  asset: AssetDto;
  actions: AssetActions;
  className?: string;
}

interface HandoffActionsProps {
  asset: AssetDto;
  actions: AssetActions;
}

/** The "use as reference image / first frame / last frame" buttons of a picture. */
function HandoffActions({ asset, actions }: HandoffActionsProps): ReactNode {
  const { t } = useI18n();
  return (
    <>
      {actions.onUseAsReference ? (
        <IconAction
          label={t('media.asset.useReference')}
          onClick={() => actions.onUseAsReference?.(asset)}
        >
          <ImagePlus size={14} aria-hidden="true" />
        </IconAction>
      ) : null}
      {actions.onUseAsFirstFrame ? (
        <IconAction
          label={t('media.asset.useFirstFrame')}
          onClick={() => actions.onUseAsFirstFrame?.(asset)}
        >
          <SkipBack size={14} aria-hidden="true" />
        </IconAction>
      ) : null}
      {actions.onUseAsLastFrame ? (
        <IconAction
          label={t('media.asset.useLastFrame')}
          onClick={() => actions.onUseAsLastFrame?.(asset)}
        >
          <SkipForward size={14} aria-hidden="true" />
        </IconAction>
      ) : null}
    </>
  );
}

/**
 * The row of actions under an asset: download, copy link, the three "use as" hand-offs for a
 * picture, and delete. Download is a plain link with the `download` attribute and copy link
 * copies the absolute URL of the same-origin path, so no action ever builds a cross-origin URL.
 */
export function AssetActionBar({ asset, actions, className }: AssetActionBarProps): ReactNode {
  const { t } = useI18n();
  const isImage = asset.kind === 'image';
  return (
    <div
      role="group"
      aria-label={t('media.asset.actions', { name: asset.title ?? t('media.asset.untitled') })}
      className={cn('flex flex-wrap items-center gap-0.5', className)}
    >
      <a
        href={asset.url}
        download={assetFileName(asset)}
        aria-label={t('media.asset.download')}
        title={t('media.asset.download')}
        className={BUTTON_CLASS}
      >
        <Download size={14} aria-hidden="true" />
      </a>
      <IconAction
        label={t('media.asset.copyLink')}
        onClick={() => {
          void copyText(absoluteAssetUrl(asset.url, window.location.origin)).then((isCopied) => {
            actions.onCopied?.(isCopied);
          });
        }}
      >
        <Link2 size={14} aria-hidden="true" />
      </IconAction>
      {isImage ? <HandoffActions asset={asset} actions={actions} /> : null}
      {actions.onDelete ? (
        <IconAction
          label={t('media.asset.delete')}
          tone="danger"
          onClick={() => actions.onDelete?.(asset)}
        >
          <Trash2 size={14} aria-hidden="true" />
        </IconAction>
      ) : null}
    </div>
  );
}
