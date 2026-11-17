'use client';

import { useMemo, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { CapabilityQuotaDto } from '@/components/console/capability-types';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { AssetViewer } from '@/components/console/media/AssetViewer';
import { ImageFormFields } from '@/components/console/media/ImageFormFields';
import { ImageResults } from '@/components/console/media/ImageResults';
import { QuotaNote } from '@/components/console/media/QuotaMeter';
import { SnippetPanel } from '@/components/console/media/snippets/SnippetPanel';
import { imageSnippetRequest } from '@/components/console/media/snippets/snippet-builders';
import { StudioLayout } from '@/components/console/media/StudioLayout';
import {
  buildImageRequest,
  clampImageCount,
  validateImageForm,
  type ImageForm,
  type ImageIssues,
} from '@/components/console/media/studio-forms';
import { readImageLimits, type ImageLimits } from '@/components/console/media/studio-limits';
import { quotaBlock, type GenerationTabProps } from '@/components/console/media/studio-state';
import { UnavailableNotice } from '@/components/console/media/UnavailableNotice';
import type { AssetViewerState } from '@/components/console/media/use-asset-viewer';
import {
  useImageAssets,
  useImageBatches,
  useImageForm,
  type ImageBatches,
} from '@/components/console/media/use-image-composer';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

interface ImageFormPanelProps {
  form: ImageForm;
  limits: ImageLimits;
  issues: ImageIssues;
  isPending: boolean;
  isUnavailable: boolean;
  quota: CapabilityQuotaDto | null;
  onChange: (next: ImageForm) => void;
  onSubmit: () => void;
}

/** The form column: fields, quota line and submit button, greyed with the capability. */
function ImageFormPanel(props: ImageFormPanelProps): ReactNode {
  const { t } = useI18n();
  const { form, limits, quota } = props;
  const cost = clampImageCount(form.count, limits);
  const isBlocked = quota ? quotaBlock(quota, cost) !== null : false;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
      noValidate
      className="space-y-4"
    >
      <fieldset disabled={props.isUnavailable} className="min-w-0 space-y-4 border-0 p-0">
        <ImageFormFields
          form={form}
          limits={limits}
          issues={props.issues}
          disabled={props.isPending}
          onChange={props.onChange}
        />
        {quota ? <QuotaNote quota={quota} cost={cost} /> : null}
        <Button
          type="submit"
          variant="primary"
          block
          loading={props.isPending}
          loadingLabel={t('media.image.generating')}
          disabled={props.isUnavailable || isBlocked}
          leftIcon={<Sparkles size={14} aria-hidden="true" />}
        >
          {t('media.image.generate')}
        </Button>
      </fieldset>
    </form>
  );
}

/** The form column: the form, and under it the example of the request it would send. */
function ImageFormColumn(props: ImageFormPanelProps): ReactNode {
  return (
    <>
      <ImageFormPanel {...props} />
      {props.isUnavailable ? null : (
        <SnippetPanel request={imageSnippetRequest(props.form, props.limits)} />
      )}
    </>
  );
}

interface ImageCanvasProps {
  generation: ImageBatches;
  viewer: AssetViewerState;
  now: number;
  actions: AssetActions;
}

/** The batches of this session; opening a picture hands its batch to the viewer. */
function ImageCanvas({ generation, viewer, now, actions }: ImageCanvasProps): ReactNode {
  return (
    <ImageResults
      batches={generation.batches}
      pendingCount={generation.pendingCount}
      failure={generation.failure}
      now={now}
      actions={actions}
      onOpen={(batch, index) => viewer.open(batch.assets, index)}
      onRetry={(batch) => {
        void generation.run({ ...batch.request, count: batch.failed }, batch);
      }}
    />
  );
}

/**
 * The image tab: prompt, size cards, count, watermark and one optional reference on the left,
 * the batches on the right. A reference arrives from any image card ("use as reference image")
 * as that asset's own URL, so refining a result never needs a download and a re-upload.
 */
export function ImageTab({
  capability,
  onSpent,
  handoff,
  onHandoff,
}: GenerationTabProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const isUnavailable = capability === undefined || !capability.available;
  const limits = useMemo(() => readImageLimits(capability?.limits ?? {}), [capability?.limits]);
  const { form, setForm, issues, setIssues } = useImageForm(limits, handoff);
  const generation = useImageBatches(onSpent);
  const { viewer, actions, deleteDialog } = useImageAssets(generation.dropAsset, onHandoff);


  function submit(): void {
    const found = validateImageForm(form, limits);
    setIssues(found);
    if (Object.keys(found).length > 0) return;
    void generation.run(buildImageRequest(form, limits), null);
  }

  return (
    <>
      <StudioLayout
        formLabel={t('media.image.formLabel')}
        form={
          <ImageFormColumn
            form={form}
            limits={limits}
            issues={issues}
            isPending={generation.pendingCount !== null}
            isUnavailable={isUnavailable}
            quota={capability?.quota ?? null}
            onChange={(next) => {
              setForm(next);
              setIssues({});
            }}
            onSubmit={submit}
          />
        }
        canvas={
          isUnavailable ? (
            <UnavailableNotice reason={capability?.unavailableReason ?? null} />
          ) : (
            <ImageCanvas generation={generation} viewer={viewer} now={now} actions={actions} />
          )
        }
      />
      <AssetViewer
        assets={viewer.assets}
        index={viewer.index}
        actions={actions}
        onClose={viewer.close}
        onIndexChange={viewer.setIndex}
      />
      {deleteDialog}
    </>
  );
}
