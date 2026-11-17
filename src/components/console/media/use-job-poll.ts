'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getMediaJob } from '@/components/console/api';
import type { JobDto } from '@/components/console/capability-types';
import { createJobPoller } from '@/components/console/media/job-poller';
import { isActiveJob } from '@/components/console/media/studio-state';

export interface UseJobPollOptions {
  /** The job as the caller holds it; polling runs only while it is queued or running. */
  job: JobDto;
  /** Called with every fresher copy of the job. */
  onJob: (job: JobDto) => void;
}

export interface JobPollState {
  /** True once reads kept failing; the card then offers a manual refresh. */
  hasGivenUp: boolean;
  /** Start polling again after a give-up. */
  retry: () => void;
}

/**
 * Keep one job fresh: 2 s then backing off to 5 s, paused while the tab is hidden, stopped on a
 * terminal status. All of the timing lives in `createJobPoller`; this hook only wires it to the
 * page's visibility and to the component's lifetime.
 */
export function useJobPoll({ job, onJob }: UseJobPollOptions): JobPollState {
  const [hasGivenUp, setHasGivenUp] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onJobRef = useRef(onJob);
  onJobRef.current = onJob;
  const jobRef = useRef(job);
  jobRef.current = job;
  const isActive = isActiveJob(job);

  useEffect(() => {
    if (!isActive) return;
    setHasGivenUp(false);
    const poller = createJobPoller({
      job: jobRef.current,
      fetchJob: (signal) => getMediaJob(jobRef.current.id, signal),
      onJob: (next) => {
        onJobRef.current(next);
      },
      onGiveUp: () => {
        setHasGivenUp(true);
      },
      isHidden: () => document.hidden,
    });
    const onVisibilityChange = (): void => {
      poller.setHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    poller.start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      poller.stop();
    };
  }, [job.id, isActive, attempt]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { hasGivenUp, retry };
}
