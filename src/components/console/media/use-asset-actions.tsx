'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { deleteMyMediaAsset } from '@/components/console/api';
import type { AssetDto } from '@/components/console/capability-types';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import { assetFileName, type HandoffTarget } from '@/components/console/media/studio-state';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface UseAssetActionsOptions {
  /** Called after the server confirmed the delete, so the caller can drop the asset. */
  onDeleted: (asset: AssetDto) => void;
  /** Present when the tab can send a picture to another form. */
  onHandoff?: (target: HandoffTarget, asset: AssetDto) => void;
}

export interface UseAssetActions {
  actions: AssetActions;
  /** The delete confirmation; render it once per tab. */
  deleteDialog: ReactNode;
}

/**
 * The asset actions every tab shares: copy link with a toast, "use as" hand-offs, and delete
 * behind a confirmation that says it cannot be undone. Deleting waits for the server before the
 * asset leaves the screen, so a failed delete never makes a file look gone.
 */
export function useAssetActions({ onDeleted, onHandoff }: UseAssetActionsOptions): UseAssetActions {
  const { t } = useI18n();
  const toast = useToast();
  const remove = useAsyncAction();
  const [target, setTarget] = useState<AssetDto | null>(null);

  const confirmDelete = useCallback(async () => {
    if (target === null) return;
    const done = await remove.run(() => deleteMyMediaAsset(target.id));
    // `run` answers `null` for a failure; a successful delete resolves to `undefined`.
    if (done === null) {
      toast.push({ title: t('media.asset.toastDeleteFailed'), tone: 'danger' });
      return;
    }
    setTarget(null);
    onDeleted(target);
    toast.push({ title: t('media.asset.toastDeleted'), tone: 'success' });
  }, [onDeleted, remove, t, target, toast]);

  const actions = useMemo<AssetActions>(
    () => ({
      onDelete: (asset) => {
        remove.reset();
        setTarget(asset);
      },
      onCopied: (isCopied) => {
        toast.push(
          isCopied
            ? { title: t('media.asset.toastCopied'), tone: 'success' }
            : { title: t('media.asset.toastCopyFailed'), tone: 'warning' },
        );
      },
      ...(onHandoff
        ? {
            onUseAsReference: (asset: AssetDto) => onHandoff('imageReference', asset),
            onUseAsFirstFrame: (asset: AssetDto) => onHandoff('firstFrame', asset),
            onUseAsLastFrame: (asset: AssetDto) => onHandoff('lastFrame', asset),
          }
        : {}),
    }),
    [onHandoff, remove, t, toast],
  );

  const deleteDialog = (
    <ConfirmDialog
      open={target !== null}
      title={t('media.asset.deleteTitle', { name: target ? assetFileName(target) : '' })}
      description={t('media.asset.deleteBody')}
      confirmLabel={t('media.asset.deleteConfirm')}
      destructive
      busy={remove.pending}
      error={remove.error ? describeMediaFailure(t, remove.error) : null}
      onCancel={() => setTarget(null)}
      onConfirm={() => {
        void confirmDelete();
      }}
    />
  );
  return { actions, deleteDialog };
}
