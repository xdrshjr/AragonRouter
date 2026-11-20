'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, runAgentProbe } from '@/components/console/api';
import type { BatchProgress } from '@/components/console/intelligence/probe-view';
import type { ProbeReport } from '@/components/console/intelligence/intelligence-types';

export interface BatchProbe {
  progress: BatchProgress | null;
  start: (modelIds: readonly string[]) => void;
  cancel: () => void;
}

interface Callbacks {
  onReport: (report: ProbeReport) => void;
  /** Called once when the run ends; `failed` counts models whose check could not run. */
  onFinish: (summary: { done: number; failed: number; cancelled: boolean }) => void;
}

/**
 * Check models one after another (never in parallel: the server allows one probe at a time and
 * each costs real tokens). Cancelling aborts the request in flight and skips the rest.
 */
export function useBatchProbe({ onReport, onFinish }: Callbacks): BatchProbe {
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const controller = useRef<AbortController | null>(null);
  const callbacks = useRef({ onReport, onFinish });
  callbacks.current = { onReport, onFinish };

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const start = useCallback((modelIds: readonly string[]) => {
    if (controller.current || modelIds.length === 0) return;
    const own = new AbortController();
    controller.current = own;
    void (async () => {
      let failed = 0;
      let done = 0;
      for (const modelId of modelIds) {
        if (own.signal.aborted) break;
        setProgress({ total: modelIds.length, done, current: modelId });
        try {
          callbacks.current.onReport(await runAgentProbe(modelId, own.signal));
        } catch (cause) {
          if (isAbortError(cause)) break;
          failed += 1;
        }
        done += 1;
      }
      const cancelled = own.signal.aborted;
      controller.current = null;
      setProgress(null);
      callbacks.current.onFinish({ done, failed, cancelled });
    })();
  }, []);

  const cancel = useCallback(() => {
    controller.current?.abort();
  }, []);

  return { progress, start, cancel };
}
