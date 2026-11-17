'use client';

import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { isTopmostDialogPanel, useDialogBehavior } from '@/components/ui/use-dialog-behavior';
import type { AssetDto } from '@/components/console/capability-types';
import {
  AssetActionBar,
  type AssetActions,
} from '@/components/console/media/AssetActionBar';
import { useI18n } from '@/i18n/LocaleProvider';

const STEP_BUTTON_CLASS = cn(
  'absolute top-1/2 -translate-y-1/2 rounded-full bg-black/55 p-2 text-white',
  'hover:bg-black/75 focus-visible:outline focus-visible:outline-2',
  'focus-visible:outline-brand',
);

interface ViewerHeaderProps {
  titleId: string;
  name: string;
  position: number;
  total: number;
  onClose: () => void;
}

function ViewerHeader({ titleId, name, position, total, onClose }: ViewerHeaderProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
      <div className="min-w-0">
        <h2 id={titleId} className="truncate text-sm font-semibold text-text">
          {t('media.viewer.label')}: {name}
        </h2>
        <p className="tabular text-[11px] leading-4 text-muted">
          {t('media.viewer.position', { index: position, total })}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label={t('media.viewer.close')}
        title={t('media.viewer.close')}
      >
        <X size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}

interface StepButtonsProps {
  onPrevious: () => void;
  onNext: () => void;
}

/** Previous and next arrows over the picture, for a set of more than one. */
function StepButtons({ onPrevious, onNext }: StepButtonsProps): ReactNode {
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={onPrevious}
        aria-label={t('media.viewer.previous')}
        className={cn(STEP_BUTTON_CLASS, 'left-2')}
      >
        <ChevronLeft size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onNext}
        aria-label={t('media.viewer.next')}
        className={cn(STEP_BUTTON_CLASS, 'right-2')}
      >
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </>
  );
}

export interface AssetViewerBodyProps {
  asset: AssetDto;
  /** 1-based position among the assets being browsed. */
  position: number;
  total: number;
  actions: AssetActions;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  panelRef?: RefObject<HTMLDivElement | null>;
}

/**
 * The viewer's markup, apart from its portal and keyboard behaviour so it can be rendered on
 * its own. A labelled modal dialog: the picture at full size, previous/next when there is more
 * than one, the same actions as the card, and a close button.
 */
export function AssetViewerBody({
  asset,
  position,
  total,
  actions,
  onClose,
  onPrevious,
  onNext,
  panelRef,
}: AssetViewerBodyProps): ReactNode {
  const { t } = useI18n();
  const titleId = useId();
  const name = asset.title ?? t('media.asset.untitled');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-[color:var(--overlay)] backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'relative z-10 flex max-h-full w-full max-w-4xl flex-col overflow-hidden',
          'rounded-card border border-border bg-surface shadow-pop',
        )}
      >
        <ViewerHeader
          titleId={titleId}
          name={name}
          position={position}
          total={total}
          onClose={onClose}
        />
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black/80">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={asset.url}
            alt={name}
            className="max-h-[70vh] w-auto max-w-full object-contain"
          />
          {total > 1 ? <StepButtons onPrevious={onPrevious} onNext={onNext} /> : null}
        </div>
        <div className="border-t border-border px-3 py-2">
          <AssetActionBar asset={asset} actions={actions} />
        </div>
      </div>
    </div>
  );
}

export interface AssetViewerProps {
  assets: readonly AssetDto[];
  /** Index of the open picture, or `null` while the viewer is closed. */
  index: number | null;
  actions: AssetActions;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

/**
 * Full-size viewer for pictures. Esc closes it, the arrow keys step through the set, focus
 * moves in on open and returns to the card that opened it, and the page behind stops scrolling
 * (all of that is the shared dialog behaviour, so the viewer cannot drift from the modals).
 */
export function AssetViewer({
  assets,
  index,
  actions,
  onClose,
  onIndexChange,
}: AssetViewerProps): ReactNode {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const isOpen = index !== null && assets[index] !== undefined;
  useDialogBehavior(isOpen, panelRef, onClose);

  const count = assets.length;
  useEffect(() => {
    if (!isOpen || index === null) return;
    function onKeyDown(event: KeyboardEvent): void {
      // A confirmation opened over the viewer owns the keyboard: arrows must not change which
      // picture is shown behind it while the dialog is about to delete another one.
      if (count < 2 || index === null || !isTopmostDialogPanel(panelRef)) return;
      if (event.key === 'ArrowLeft') onIndexChange((index - 1 + count) % count);
      if (event.key === 'ArrowRight') onIndexChange((index + 1) % count);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, index, count, onIndexChange]);

  if (!isOpen || index === null || typeof document === 'undefined') return null;
  const asset = assets[index];
  if (asset === undefined) return null;
  return createPortal(
    <AssetViewerBody
      asset={asset}
      position={index + 1}
      total={count}
      actions={actions}
      onClose={onClose}
      onPrevious={() => onIndexChange((index - 1 + count) % count)}
      onNext={() => onIndexChange((index + 1) % count)}
      panelRef={panelRef}
    />,
    document.body,
  );
}
