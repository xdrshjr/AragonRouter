'use client';

import type { ReactNode } from 'react';
import { Ban, Eye } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { JobDto } from '@/components/console/capability-types';
import {
  formatElapsed,
  isJobLive,
  jobElapsedMs,
  jobTone,
  shortJobId,
} from '@/components/console/capabilities/capability-state';
import {
  JOB_PHASE_KEYS,
  JOB_STATUS_KEYS,
  jobErrorKey,
} from '@/components/console/capabilities/capability-copy';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { useI18n } from '@/i18n/LocaleProvider';

/** What cancelling a video job does and does not do: the upstream keeps running and billing. */
export function CancelJobNotice(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <p className="font-medium text-text">{t('capability.jobs.cancelWarning')}</p>
      <p>{t('capability.jobs.cancelBody')}</p>
    </div>
  );
}

export interface CancelJobDialogProps {
  job: JobDto | null;
  isBusy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The confirmation before a video job is cancelled. */
export function CancelJobDialog({
  job,
  isBusy,
  error,
  onConfirm,
  onCancel,
}: CancelJobDialogProps): ReactNode {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      open={job !== null}
      title={t('capability.jobs.cancelTitle', { id: job ? shortJobId(job.id) : '' })}
      description={<CancelJobNotice />}
      confirmLabel={t('capability.jobs.cancelConfirm')}
      cancelLabel={t('capability.jobs.cancelKeep')}
      destructive
      busy={isBusy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/** The finished video of a job, played in place. */
export function JobPreviewDialog({
  job,
  onClose,
}: {
  job: JobDto | null;
  onClose: () => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Modal
      open={job !== null}
      onClose={onClose}
      title={t('capability.jobs.previewTitle')}
      size="lg"
    >
      {job?.asset ? (
        <video
          controls
          preload="metadata"
          src={job.asset.url}
          className="max-h-[60vh] w-full rounded-md border border-border bg-surface-2"
        />
      ) : null}
    </Modal>
  );
}

function JobStatusBlock({ job }: { job: JobDto }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge
        tone={jobTone(job.status)}
        label={t(JOB_STATUS_KEYS[job.status])}
        srPrefix={t('capability.jobs.srStatus')}
        icon={isJobLive(job.status) ? <Spinner size={11} label={null} /> : undefined}
      />
      {job.phase !== null && isJobLive(job.status) ? (
        <span className="text-[11px] leading-4 text-muted">{t(JOB_PHASE_KEYS[job.phase])}</span>
      ) : null}
    </div>
  );
}

function JobErrorText({ job }: { job: JobDto }): ReactNode {
  const { t } = useI18n();
  if (job.error === null) return <span className="text-muted">{'—'}</span>;
  const key = jobErrorKey(job.error.code);
  return (
    <span className="text-xs leading-5 text-danger" title={job.error.message ?? job.error.code}>
      {key !== null ? t(key) : job.error.code}
    </span>
  );
}

function JobOwner({ job }: { job: JobDto }): ReactNode {
  const { t } = useI18n();
  if (job.origin === 'admin_test') {
    return <Badge tone="info">{t('capability.jobs.adminTest')}</Badge>;
  }
  const owner = job.userId ?? job.apiKeyId ?? null;
  return owner === null ? (
    <span className="text-muted">{'—'}</span>
  ) : (
    <span className="mono text-xs" title={owner}>
      {owner.slice(0, 8)}
    </span>
  );
}

function jobSettings(job: JobDto): string {
  const parts = [
    job.params.duration === null ? null : `${job.params.duration}s`,
    job.params.resolution,
    job.params.aspectRatio,
  ];
  return parts.filter((part): part is string => part !== null).join(' · ');
}

export interface JobRowActions {
  onPreview: (job: JobDto) => void;
  onCancel: (job: JobDto) => void;
}

function JobButtons({ job, onPreview, onCancel }: JobRowActions & { job: JobDto }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-end gap-1.5">
      {job.asset !== null ? (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Eye size={12} aria-hidden="true" />}
          onClick={() => {
            onPreview(job);
          }}
        >
          {t('capability.jobs.preview')}
        </Button>
      ) : null}
      {isJobLive(job.status) ? (
        <Button
          size="sm"
          variant="danger"
          leftIcon={<Ban size={12} aria-hidden="true" />}
          onClick={() => {
            onCancel(job);
          }}
        >
          {t('capability.jobs.cancel')}
        </Button>
      ) : null}
    </div>
  );
}

export interface JobsTableProps extends JobRowActions {
  jobs: readonly JobDto[];
  now: number;
  narrow: boolean;
}

interface JobCardProps extends JobRowActions {
  job: JobDto;
  now: number;
}

function JobCard({ job, now, ...actions }: JobCardProps): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <span className="mono text-xs text-muted">{job.id.slice(0, 8)}</span>
        <JobStatusBlock job={job} />
      </div>
      <p className="text-xs text-muted">
        {job.model ?? '—'} {jobSettings(job)}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <JobOwner job={job} />
        <span className="tabular text-muted">
          {t('capability.jobs.elapsedValue', { time: formatElapsed(jobElapsedMs(job, now)) })}
        </span>
      </div>
      {job.error ? <JobErrorText job={job} /> : null}
      <JobButtons job={job} {...actions} />
    </Card>
  );
}

/** The video-job table; below 640 px it is a list of cards. */
export function JobsTable({ jobs, now, narrow, ...actions }: JobsTableProps): ReactNode {
  const { t } = useI18n();
  if (narrow) {
    return (
      <ul className="space-y-2.5" aria-label={t('capability.jobs.caption')}>
        {jobs.map((job) => (
          <li key={job.id}>
            <JobCard job={job} now={now} {...actions} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table minWidth={900} caption={t('capability.jobs.caption')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('capability.jobs.colJob')}</TableHead>
          <TableHead>{t('capability.jobs.colStatus')}</TableHead>
          <TableHead>{t('capability.jobs.colUser')}</TableHead>
          <TableHead>{t('capability.jobs.colModel')}</TableHead>
          <TableHead>{t('capability.jobs.colElapsed')}</TableHead>
          <TableHead>{t('capability.jobs.colError')}</TableHead>
          <TableHead align="right">{t('capability.jobs.colActions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {jobs.map((job) => (
          <TableRow key={job.id} hover>
            <TableCell>
              <span className="mono text-xs" title={job.id}>
                {job.id.slice(0, 8)}
              </span>
            </TableCell>
            <TableCell>
              <JobStatusBlock job={job} />
            </TableCell>
            <TableCell>
              <JobOwner job={job} />
            </TableCell>
            <TableCell>
              <span className="block text-xs">{job.model ?? '—'}</span>
              <span className="block text-[11px] leading-4 text-muted">{jobSettings(job)}</span>
            </TableCell>
            <TableCell numeric className="whitespace-nowrap text-xs">
              {formatElapsed(jobElapsedMs(job, now))}
            </TableCell>
            <TableCell className="max-w-[16rem]">
              <JobErrorText job={job} />
            </TableCell>
            <TableCell>
              <JobButtons job={job} {...actions} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
