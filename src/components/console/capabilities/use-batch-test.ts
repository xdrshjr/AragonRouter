'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { bulkCapabilityCredentials, isAbortError } from '@/components/console/api';
import { PROBE_BATCH_MAX } from '@/components/console/capability-types';
import { chunkIds } from '@/components/console/capabilities/capability-state';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

export interface BatchTestState {
  isRunning: boolean;
  /** Keys whose batch has finished. */
  done: number;
  total: number;
}

const IDLE: BatchTestState = { isRunning: false, done: 0, total: 0 };

interface Tally {
  affected: number;
  skipped: number;
  isCancelled: boolean;
}

/**
 * "Test all": the ids go to the probe endpoint in batches of at most 25 keys (the endpoint
 * itself probes at most five at a time), one batch after the other, so a 500-key pool never
 * bursts the upstream. Progress is the number of keys whose batch finished; Cancel stops
 * after the batch in flight. `onBatchDone` refetches the rows so the table fills in live.
 */
export function useBatchTest(providerId: string, onBatchDone: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const [state, setState] = useState<BatchTestState>(IDLE);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const start = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      const controller = new AbortController();
      controllerRef.current = controller;
      setState({ isRunning: true, done: 0, total: ids.length });
      const tally: Tally = { affected: 0, skipped: 0, isCancelled: false };
      try {
        for (const batch of chunkIds(ids, PROBE_BATCH_MAX)) {
          if (controller.signal.aborted) break;
          const result = await bulkCapabilityCredentials(
            providerId,
            { action: 'test', ids: batch },
            controller.signal,
          );
          tally.affected += result.affected;
          tally.skipped += result.skipped;
          setState((current) => ({ ...current, done: current.done + batch.length }));
          onBatchDone();
        }
      } catch (cause) {
        if (!isAbortError(cause)) reportFailure(cause, 'capability.credential.testAllFailed');
      } finally {
        tally.isCancelled = controller.signal.aborted;
        controllerRef.current = null;
        setState(IDLE);
      }
      const titleKey = tally.isCancelled
        ? 'capability.credential.testAllCancelled'
        : 'capability.credential.testAllDone';
      toast.push({
        title: t(titleKey, { affected: tally.affected, skipped: tally.skipped }),
        tone: 'info',
      });
    },
    [onBatchDone, providerId, reportFailure, t, toast],
  );

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  return { state, start, cancel };
}
