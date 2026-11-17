'use client';

import { useState, type ReactNode } from 'react';
import { RefreshCw, RotateCcw, Square } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/components/ui/cn';
import { cancelMediaJob } from '@/components/console/api';
import type { JobDto, JobStatus } from '@/components/console/capability-types';
import { AssetActionBar, type AssetActions } from '@/components/console/media/AssetActionBar';
import { JOB_PHASE_KEYS, JOB_STATUS_KEYS } from '@/components/console/media/media-copy';
import {
  describeJobFailure,
  describeMediaFailure,
} from '@/components/console/media/media-error-copy';
import {
  formatElapsed,
  isActiveJob,
  jobElapsedMs,
  phaseSteps,
  type PhaseStep,
} from '@/components/console/media/studio-state';
import { useJobPoll } from '@/components/console/media/use-job-poll';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

const STATUS_TONES: Readonly<Record<JobStatus, BadgeTone>> = {
  queued: 'neutral',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
  expired: 'warning',
  cancelled: 'neutral',
};

/** The fill of one phase segment: filled for done, pulsing for current, tinted when stopped. */
function segmentClass(step: PhaseStep, status: JobStatus): string {
  if (step.state === 'done') return 'bg-brand';
  if (step.state === 'current') return 'bg-brand motion-safe:animate-pulse';
  if (step.state === 'stopped') return status === 'failed' ? 'bg-danger' : 'bg-warning';
  return 'bg-surface-2';
}

interface PhaseBarProps {
  job: JobDto;
}

/** queued, generating, downloading, done: the step the job is on is marked, not just coloured. */
export function JobPhaseBar({ job }: PhaseBarProps): ReactNode {
  const { t } = useI18n();
  return (
    <ol aria-label={t('media.job.phasesLabel')} className="grid grid-cols-4 gap-1.5">
      {phaseSteps(job).map((step) => (
        <li
          key={step.phase}
          data-state={step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}
          className="min-w-0 space-y-1"
        >
          <span className={cn('block h-1.5 rounded-full', segmentClass(step, job.status))} />
          <span
            className={cn(
              'block truncate text-[11px] leading-4',
              step.state === 'pending' ? 'text-muted' : 'font-medium text-text',
            )}
          >
            {t(JOB_PHASE_KEYS[step.phase])}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** How much of a job id stands in for its name when the prompt is not at hand. */
const SHORT_ID_CHARS = 8;
/** How much of the prompt names a job in the dialog title. */
const NAME_PROMPT_CHARS = 40;

/** What the member calls this job: the start of their own prompt, as the card shows it. */
export function nameOfJob(job: Pick<JobDto, 'id'> & { params: { prompt?: string } }): string {
  const prompt = job.params.prompt?.replace(/\s+/g, ' ').trim() ?? '';
  if (prompt.length === 0) return job.id.slice(0, SHORT_ID_CHARS);
  if (prompt.length <= NAME_PROMPT_CHARS) return prompt;
  return `${prompt.slice(0, NAME_PROMPT_CHARS).trimEnd()}...`;
}

/**
 * The copy of the cancel confirmation; the consequence is the point of it (spec 3.5), and the
 * title names the job by the prompt the member wrote, so they know which one they are about
 * to stop.
 */
export function buildCancelDialogCopy(t: Translate, jobName: string): {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
} {
  return {
    title: t('media.job.cancelTitle', { name: jobName }),
    description: t('media.job.cancelBody'),
    confirmLabel: t('media.job.cancelConfirm'),
    cancelLabel: t('media.job.cancelKeep'),
  };
}

function failureText(t: Translate, job: JobDto): string | null {
  if (job.status === 'cancelled') return t('media.job.cancelledNote');
  if (job.status === 'failed' || job.status === 'expired') {
    if (job.error !== null) return describeJobFailure(t, job.error.code);
    return job.status === 'expired' ? t('media.job.expiredNote') : describeJobFailure(t, null);
  }
  return null;
}

export interface JobCardViewProps {
  job: JobDto;
  now: number;
  /** True once polling gave up; the card then offers a manual refresh. */
  hasGivenUp?: boolean;
  onCancel?: () => void;
  onReuse?: (job: JobDto) => void;
  onRetryPoll?: () => void;
  actions: AssetActions;
}

function JobFacts({ job }: { job: JobDto }): ReactNode {
  const { t } = useI18n();
  const { duration, resolution, aspectRatio } = job.params;
  // The model id is left out on purpose: a custom model is an endpoint id of the upstream, which
  // a member has no business reading (the form shows the model by its display label).
  if (duration === null || resolution === null || aspectRatio === null) return null;
  return (
    <p className="truncate text-[11px] leading-4 text-muted">
      {t('media.job.details', { duration, resolution, ratio: aspectRatio })}
    </p>
  );
}

function JobOutcome({ job, onReuse, actions }: JobCardViewProps): ReactNode {
  const { t } = useI18n();
  const failure = failureText(t, job);
  if (job.status === 'succeeded' && job.asset !== null) {
    return (
      <div className="space-y-1.5">
        <video
          src={job.asset.url}
          controls
          preload="metadata"
          aria-label={t('media.job.videoLabel')}
          className="w-full rounded-md bg-black"
        />
        <AssetActionBar asset={job.asset} actions={actions} />
      </div>
    );
  }
  if (failure === null) return null;
  return (
    <div className="space-y-2">
      <p
        role="alert"
        className={cn(
          'rounded-md border border-border bg-surface-2 px-2.5 py-2',
          'text-xs leading-5 text-text',
        )}
      >
        {failure}
      </p>
      {onReuse ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onReuse(job)}
          leftIcon={<RotateCcw size={13} aria-hidden="true" />}
        >
          {t('media.job.reuse')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * One video job as plain markup: status, the phase bar, elapsed time, and - by status - the
 * cancel button, the finished video, or the reason it ended. The live status sentence sits in a
 * polite live region so a screen reader hears each phase change once.
 */
export function JobCardView(props: JobCardViewProps): ReactNode {
  const { job, now, hasGivenUp = false, onCancel, onRetryPoll } = props;
  const { t } = useI18n();
  const status = t(JOB_STATUS_KEYS[job.status]);
  const prompt = job.params.prompt;
  return (
    <article
      aria-label={status}
      data-status={job.status}
      className="space-y-2.5 rounded-card border border-border bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={STATUS_TONES[job.status]} dot>
          {status}
        </Badge>
        <span className="tabular text-[11px] text-muted">
          {t('media.job.elapsed', { time: formatElapsed(jobElapsedMs(job, now)) })}
        </span>
      </div>
      {prompt ? <p className="line-clamp-2 text-xs leading-5 text-text">{prompt}</p> : null}
      <JobFacts job={job} />
      <JobPhaseBar job={job} />
      <p aria-live="polite" className="sr-only">
        {t('media.job.announce', { status })}
      </p>
      {hasGivenUp && onRetryPoll ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>{t('media.job.pollFailed')}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={onRetryPoll}
            leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          >
            {t('media.job.refresh')}
          </Button>
        </div>
      ) : null}
      <JobOutcome {...props} />
      {isActiveJob(job) && onCancel ? (
        <Button
          size="sm"
          variant="danger"
          onClick={onCancel}
          leftIcon={<Square size={12} aria-hidden="true" />}
        >
          {t('media.job.cancel')}
        </Button>
      ) : null}
    </article>
  );
}

export interface JobCardProps {
  job: JobDto;
  onJobChange: (job: JobDto) => void;
  onReuse?: (job: JobDto) => void;
  actions: AssetActions;
}

/**
 * A live job card: polls the job while it is queued or running (2 s backing off to 5 s, paused
 * in a hidden tab), ticks the elapsed time, and runs the cancel flow behind a confirmation that
 * states the upstream task keeps running and keeps billing.
 */
export function JobCard({ job, onJobChange, onReuse, actions }: JobCardProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const now = useNow(isActiveJob(job) ? 1000 : 60_000);
  const poll = useJobPoll({ job, onJob: onJobChange });
  const cancel = useAsyncAction();
  const [isConfirming, setIsConfirming] = useState(false);

  async function confirmCancel(): Promise<void> {
    const result = await cancel.run(() => cancelMediaJob(job.id));
    if (result === null) {
      toast.push({ title: t('media.job.toastCancelFailed'), tone: 'danger' });
      return;
    }
    setIsConfirming(false);
    onJobChange(result.job);
    toast.push({
      title: t('media.job.toastCancelled'),
      description: t('media.job.cancelledNote'),
      tone: 'info',
    });
  }

  const dialog = buildCancelDialogCopy(t, nameOfJob(job));
  return (
    <>
      <JobCardView
        job={job}
        now={now}
        hasGivenUp={poll.hasGivenUp}
        onCancel={() => {
          cancel.reset();
          setIsConfirming(true);
        }}
        onReuse={onReuse}
        onRetryPoll={poll.retry}
        actions={actions}
      />
      <ConfirmDialog
        open={isConfirming}
        title={dialog.title}
        description={dialog.description}
        confirmLabel={dialog.confirmLabel}
        cancelLabel={dialog.cancelLabel}
        destructive
        busy={cancel.pending}
        error={cancel.error ? describeMediaFailure(t, cancel.error) : null}
        onCancel={() => setIsConfirming(false)}
        onConfirm={() => {
          void confirmCancel();
        }}
      />
    </>
  );
}
