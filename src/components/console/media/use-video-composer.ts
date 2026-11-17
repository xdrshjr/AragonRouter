'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useToast } from '@/components/ui/Toast';
import { submitMediaVideo, type VideoGenerationRequest } from '@/components/console/api';
import type { JobDto } from '@/components/console/capability-types';
import { describeMediaFailure } from '@/components/console/media/media-error-copy';
import {
  applyFrameHandoff,
  initialVideoForm,
  reconcileVideoForm,
  type FrameHandoff,
  type VideoForm,
  type VideoIssues,
} from '@/components/console/media/studio-forms';
import type { VideoLimits } from '@/components/console/media/studio-limits';
import type { Handoff } from '@/components/console/media/studio-state';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** Jobs kept on screen; the rest are one tab away in My assets. */
const MAX_JOBS = 8;

const HANDOFF_TOAST_KEYS = {
  firstFrame: 'media.video.handoffFirst',
  lastFrame: 'media.video.handoffLast',
} as const;

const BLOCKED_TOAST_KEYS = {
  modeUnsupported: 'media.video.handoffBlockedMode',
  lastFrameUnsupported: 'media.video.handoffBlockedLast',
} as const;

/** A form for the hand-off that is waiting when the tab first mounts, if it is a frame. */
function startingForm(limits: VideoLimits, handoff: Handoff | null): VideoForm {
  const base = initialVideoForm(limits);
  if (handoff === null || handoff.target === 'imageReference') return base;
  const outcome: FrameHandoff = applyFrameHandoff(base, handoff.target, handoff.url, limits);
  return outcome.applied ? outcome.form : base;
}

export interface VideoFormState {
  form: VideoForm;
  setForm: Dispatch<SetStateAction<VideoForm>>;
  issues: VideoIssues;
  setIssues: Dispatch<SetStateAction<VideoIssues>>;
}

/**
 * The video form's state. A frame handed over from a library card ("use as first / last
 * frame") is applied when the selected model can take it, and refused - with the reason in a
 * toast - when it cannot, instead of silently dropping the picture.
 */
export function useVideoForm(limits: VideoLimits, handoff: Handoff | null): VideoFormState {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState<VideoForm>(() => startingForm(limits, handoff));
  const [issues, setIssues] = useState<VideoIssues>({});
  const lastHandoff = useRef(handoff?.nonce ?? 0);
  const formRef = useRef(form);
  formRef.current = form;

  // A catalogue that arrives (or changes) after mount can leave the form on a model it lacks.
  useEffect(() => {
    setForm((current) => reconcileVideoForm(current, limits));
  }, [limits]);

  useEffect(() => {
    if (handoff === null || handoff.nonce === lastHandoff.current) return;
    lastHandoff.current = handoff.nonce;
    if (handoff.target === 'imageReference') return;
    const outcome = applyFrameHandoff(formRef.current, handoff.target, handoff.url, limits);
    if (outcome.applied) {
      setForm(outcome.form);
      toast.push({ title: t(HANDOFF_TOAST_KEYS[handoff.target]), tone: 'info' });
      return;
    }
    toast.push({ title: t(BLOCKED_TOAST_KEYS[outcome.reason]), tone: 'warning' });
  }, [handoff, limits, t, toast]);

  return { form, setForm, issues, setIssues };
}

export interface VideoJobs {
  jobs: JobDto[];
  isPending: boolean;
  failure: string | null;
  send: (request: VideoGenerationRequest) => Promise<void>;
  replaceJob: (next: JobDto) => void;
  /** An asset was deleted: a job that pointed at it no longer has a video to play. */
  dropAsset: (asset: { id: string }) => void;
}

/** Submitting video jobs and keeping the session's job cards. */
export function useVideoJobs(onSpent: () => void): VideoJobs {
  const { t } = useI18n();
  const toast = useToast();
  const submit = useAsyncAction();
  const [jobs, setJobs] = useState<JobDto[]>([]);

  const send = useCallback(
    async (request: VideoGenerationRequest) => {
      const job = await submit.run(() => submitMediaVideo(request));
      onSpent();
      if (job === null) {
        toast.push({ title: t('media.video.toastFailed'), tone: 'danger' });
        return;
      }
      setJobs((current) =>
        [job, ...current.filter((entry) => entry.id !== job.id)].slice(0, MAX_JOBS),
      );
      toast.push({ title: t('media.video.toastSubmitted'), tone: 'success' });
    },
    [onSpent, submit, t, toast],
  );

  const replaceJob = useCallback((next: JobDto) => {
    setJobs((current) => current.map((job) => (job.id === next.id ? next : job)));
  }, []);
  const dropAsset = useCallback((asset: { id: string }) => {
    setJobs((current) =>
      current.map((job) => (job.asset?.id === asset.id ? { ...job, asset: null } : job)),
    );
  }, []);

  const failure = submit.error ? describeMediaFailure(t, submit.error) : null;
  return { jobs, isPending: submit.pending, failure, send, replaceJob, dropAsset };
}
