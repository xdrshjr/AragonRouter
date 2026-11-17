'use client';

import { useEffect, useState } from 'react';
import { isAbortError, listCapabilityJobs } from '@/components/console/api';
import type { JobDto } from '@/components/console/capability-types';
import { isJobTerminal } from '@/components/console/capabilities/capability-state';

const POLL_INTERVAL_MS = 3000;
const SEARCH_WINDOW = 50;

export interface JobWatch {
  job: JobDto | null;
  /** True once a poll failed for a reason other than the job being unknown yet. */
  hasFailed: boolean;
}

/**
 * Follow one video job (the live test of `ai_video` returns a job id, not a video) until it
 * reaches a terminal state. The admin API has no single-job read, so each poll asks for the
 * newest jobs of the capability and picks the id out of them; a live-test job was created a
 * moment ago, so it is always inside that window. Polling stops on a terminal state and on
 * unmount, and a poll that fails is retried on the next tick instead of giving up.
 */
export function useJobWatch(jobId: string | null): JobWatch {
  const [watch, setWatch] = useState<JobWatch>({ job: null, hasFailed: false });

  useEffect(() => {
    if (jobId === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll(): Promise<void> {
      try {
        const page = await listCapabilityJobs(
          { capabilityId: 'ai_video', limit: SEARCH_WINDOW },
          controller.signal,
        );
        const found = page.data.find((candidate) => candidate.id === jobId) ?? null;
        setWatch({ job: found, hasFailed: false });
        if (found !== null && isJobTerminal(found.status)) return;
      } catch (cause) {
        if (isAbortError(cause)) return;
        setWatch((current) => ({ ...current, hasFailed: true }));
      }
      timer = setTimeout(() => {
        void poll();
      }, POLL_INTERVAL_MS);
    }

    void poll();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [jobId]);

  return watch;
}
