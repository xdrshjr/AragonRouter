'use client';

import { useMemo, type ReactNode } from 'react';
import { Clapperboard, Film } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import type { CapabilityQuotaDto, JobDto } from '@/components/console/capability-types';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { JobCard } from '@/components/console/media/JobCard';
import { QuotaNote } from '@/components/console/media/QuotaMeter';
import { SnippetPanel } from '@/components/console/media/snippets/SnippetPanel';
import { videoSnippetRequest } from '@/components/console/media/snippets/snippet-builders';
import { FailureAlert, StudioLayout } from '@/components/console/media/StudioLayout';
import { UnavailableNotice } from '@/components/console/media/UnavailableNotice';
import { VideoFormFields } from '@/components/console/media/VideoFormFields';
import {
  applyJobSettings,
  buildVideoRequest,
  findVideoModel,
  resolveVideoConstraints,
  validateVideoForm,
  type VideoForm,
  type VideoIssues,
} from '@/components/console/media/studio-forms';
import { readVideoLimits, type VideoLimits } from '@/components/console/media/studio-limits';
import { quotaBlock, type GenerationTabProps } from '@/components/console/media/studio-state';
import { useAssetActions } from '@/components/console/media/use-asset-actions';
import { useVideoForm, useVideoJobs } from '@/components/console/media/use-video-composer';
import { useI18n } from '@/i18n/LocaleProvider';

interface VideoFormPanelProps {
  form: VideoForm;
  limits: VideoLimits;
  issues: VideoIssues;
  isPending: boolean;
  isUnavailable: boolean;
  isBlocked: boolean;
  quota: CapabilityQuotaDto | null;
  onChange: (next: VideoForm) => void;
  onSubmit: () => void;
}

/** The form column: the fields, the cost note, the quota line and the submit button. */
function VideoFormPanel(props: VideoFormPanelProps): ReactNode {
  const { t } = useI18n();
  const { form, limits } = props;
  const constraints = resolveVideoConstraints(findVideoModel(limits, form.model), form.mode);
  const hasMode = constraints.modes.some((option) => option.available);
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
        <VideoFormFields
          form={form}
          limits={limits}
          issues={props.issues}
          disabled={props.isPending}
          onChange={props.onChange}
        />
        <p className="text-[11px] leading-4 text-muted">{t('media.video.costNote')}</p>
        {props.quota ? <QuotaNote quota={props.quota} cost={1} /> : null}
        <Button
          type="submit"
          variant="primary"
          block
          loading={props.isPending}
          loadingLabel={t('media.video.submitting')}
          disabled={props.isUnavailable || props.isBlocked || !hasMode}
          leftIcon={<Clapperboard size={14} aria-hidden="true" />}
        >
          {t('media.video.submit')}
        </Button>
      </fieldset>
    </form>
  );
}

/** The form column: the form, and under it the submit and the poll it would lead to. */
function VideoFormColumn(props: VideoFormPanelProps): ReactNode {
  return (
    <>
      <VideoFormPanel {...props} />
      {props.isUnavailable ? null : (
        <SnippetPanel request={videoSnippetRequest(props.form, props.limits)} hasJobPoll />
      )}
    </>
  );
}

interface VideoCanvasProps {
  jobs: readonly JobDto[];
  failure: string | null;
  isPending: boolean;
  actions: AssetActions;
  onJobChange: (job: JobDto) => void;
  onReuse: (job: JobDto) => void;
}

/** The right-hand canvas: a failed submit, the empty state, or one card per job. */
function VideoCanvas(props: VideoCanvasProps): ReactNode {
  const { t } = useI18n();
  const { jobs, failure, isPending } = props;
  return (
    <div className="space-y-3">
      {failure !== null ? <FailureAlert message={failure} /> : null}
      {isPending ? <Spinner size={16} /> : null}
      {jobs.length === 0 && failure === null && !isPending ? (
        <EmptyState
          icon={<Film size={18} aria-hidden="true" />}
          title={t('media.video.emptyTitle')}
          description={t('media.video.emptyBody')}
        />
      ) : null}
      {jobs.map((job) => (
        <JobCard
          key={job.id}
          job={job}
          onJobChange={props.onJobChange}
          onReuse={props.onReuse}
          actions={props.actions}
        />
      ))}
    </div>
  );
}

/**
 * The video tab: a form that follows the model/profile table on the left, a card per job on the
 * right. Submitting only *accepts* a job (202), so the card is what the member watches: its
 * phase bar, the elapsed time, cancel, and the finished video. Jobs keep polling while the
 * member is on another tab, because every tab stays mounted once it has been opened.
 */
export function VideoTab({ capability, onSpent, handoff }: GenerationTabProps): ReactNode {
  const { t } = useI18n();
  const isUnavailable = capability === undefined || !capability.available;
  const limits = useMemo(() => readVideoLimits(capability?.limits ?? {}), [capability?.limits]);
  const { form, setForm, issues, setIssues } = useVideoForm(limits, handoff);
  const video = useVideoJobs(onSpent);
  const { actions, deleteDialog } = useAssetActions({ onDeleted: video.dropAsset });

  function submit(): void {
    const found = validateVideoForm(form, limits);
    setIssues(found);
    if (Object.keys(found).length === 0) void video.send(buildVideoRequest(form, limits));
  }

  return (
    <>
      <StudioLayout
        formLabel={t('media.video.formLabel')}
        form={
          <VideoFormColumn
            form={form}
            limits={limits}
            issues={issues}
            isPending={video.isPending}
            isUnavailable={isUnavailable}
            isBlocked={capability ? quotaBlock(capability.quota, 1) !== null : false}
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
            <VideoCanvas
              jobs={video.jobs}
              failure={video.failure}
              isPending={video.isPending}
              actions={actions}
              onJobChange={video.replaceJob}
              onReuse={(source) =>
                setForm((current) => applyJobSettings(current, source, limits))
              }
            />
          )
        }
      />
      {deleteDialog}
    </>
  );
}
