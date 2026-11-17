'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  generateMediaImages,
  type ImageGenerationRequest,
  type ImageGenerationResult,
} from '@/components/console/api';
import type { AssetDto } from '@/components/console/capability-types';
import type { ImageBatch } from '@/components/console/media/ImageResults';
import {
  describeErrorCode,
  describeMediaFailure,
} from '@/components/console/media/media-error-copy';
import {
  applyImageReference,
  initialImageForm,
  type ImageForm,
  type ImageIssues,
} from '@/components/console/media/studio-forms';
import type { ImageLimits } from '@/components/console/media/studio-limits';
import {
  mergeById,
  type Handoff,
  type HandoffTarget,
} from '@/components/console/media/studio-state';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { useAssetActions } from '@/components/console/media/use-asset-actions';
import { useAssetViewer, type AssetViewerState } from '@/components/console/media/use-asset-viewer';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** Newest batches kept on screen; older ones live in My assets anyway. */
const MAX_BATCHES = 6;

export interface ImageFormState {
  form: ImageForm;
  setForm: Dispatch<SetStateAction<ImageForm>>;
  issues: ImageIssues;
  setIssues: Dispatch<SetStateAction<ImageIssues>>;
}

/**
 * The image form's state. A reference handed over from a library card ("use as reference
 * image") fills the form with that asset's own URL, whether the tab was just opened for it or
 * was already mounted.
 */
export function useImageForm(limits: ImageLimits, handoff: Handoff | null): ImageFormState {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState<ImageForm>(() => {
    const base = initialImageForm(limits);
    return handoff?.target === 'imageReference' ? applyImageReference(base, handoff.url) : base;
  });
  const [issues, setIssues] = useState<ImageIssues>({});
  const lastHandoff = useRef(handoff?.nonce ?? 0);

  useEffect(() => {
    if (handoff === null || handoff.nonce === lastHandoff.current) return;
    lastHandoff.current = handoff.nonce;
    if (handoff.target !== 'imageReference') return;
    setForm((current) => applyImageReference(current, handoff.url));
    toast.push({ title: t('media.asset.toastReference'), tone: 'info' });
  }, [handoff, t, toast]);

  return { form, setForm, issues, setIssues };
}

/** The batch a result makes: a new one, or the retried one with its missing images filled in. */
function batchFrom(
  request: ImageGenerationRequest,
  result: ImageGenerationResult,
  retryOf: ImageBatch | null,
  freshId: string,
): ImageBatch {
  const total = retryOf?.total ?? request.count ?? 1;
  const assets = retryOf ? mergeById(retryOf.assets, result.assets) : result.assets;
  return {
    id: retryOf?.id ?? freshId,
    prompt: request.prompt,
    assets,
    failed: Math.max(0, total - assets.length),
    total,
    request: retryOf?.request ?? request,
  };
}

export interface ImageAssets {
  viewer: AssetViewerState;
  actions: AssetActions;
  deleteDialog: ReactNode;
}

/**
 * The asset actions of the image tab and the viewer they share: deleting a picture closes the
 * viewer and drops it from the batches, and "use as ..." sends it to another form.
 */
export function useImageAssets(
  dropAsset: (asset: AssetDto) => void,
  onHandoff: (target: HandoffTarget, asset: AssetDto) => void,
): ImageAssets {
  const viewer = useAssetViewer();
  const { close } = viewer;
  const onDeleted = useCallback(
    (asset: AssetDto) => {
      close();
      dropAsset(asset);
    },
    [close, dropAsset],
  );
  const { actions, deleteDialog } = useAssetActions({ onDeleted, onHandoff });
  return { viewer, actions, deleteDialog };
}

export interface ImageBatches {
  batches: ImageBatch[];
  /** Images being generated right now, or `null`. */
  pendingCount: number | null;
  failure: string | null;
  run: (request: ImageGenerationRequest, retryOf: ImageBatch | null) => Promise<void>;
  dropAsset: (asset: AssetDto) => void;
}

/** Generating images and keeping the session's batches, partial results and retries included. */
export function useImageBatches(onSpent: () => void): ImageBatches {
  const { t } = useI18n();
  const toast = useToast();
  const generate = useAsyncAction();
  const [batches, setBatches] = useState<ImageBatch[]>([]);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const sequence = useRef(0);

  const run = useCallback(
    async (request: ImageGenerationRequest, retryOf: ImageBatch | null) => {
      setFailure(null);
      setPendingCount(request.count ?? 1);
      const result = await generate.run(() => generateMediaImages(request));
      setPendingCount(null);
      onSpent();
      if (result === null || result.assets.length === 0) {
        if (result !== null) setFailure(describeErrorCode(t, result.errors[0]?.code ?? null));
        toast.push({ title: t('media.image.toastFailed'), tone: 'danger' });
        return;
      }
      sequence.current += 1;
      const next = batchFrom(request, result, retryOf, `batch-${sequence.current}`);
      setBatches((current) =>
        [next, ...current.filter((entry) => entry.id !== next.id)].slice(0, MAX_BATCHES),
      );
      toast.push(
        next.failed === 0
          ? { title: t('media.image.toastDone'), tone: 'success' }
          : {
              title: t('media.image.toastPartial', { ok: next.assets.length, total: next.total }),
              tone: 'warning',
            },
      );
    },
    [generate, onSpent, t, toast],
  );

  const dropAsset = useCallback((asset: AssetDto) => {
    setBatches((current) =>
      current.map((batch) => ({
        ...batch,
        assets: batch.assets.filter((entry) => entry.id !== asset.id),
      })),
    );
  }, []);

  const requestFailure = generate.error ? describeMediaFailure(t, generate.error) : null;
  return { batches, pendingCount, failure: failure ?? requestFailure, run, dropAsset };
}
