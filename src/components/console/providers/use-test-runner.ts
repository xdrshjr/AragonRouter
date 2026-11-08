'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { describeApiFailure } from '@/components/console/api';
import { NO_CREDIT_TOAST_TITLE, NO_ENABLED_TO_TEST } from '@/components/console/credential-copy';
import {
  TEST_CONCURRENCY_DEFAULT,
  type QueueMode,
} from '@/components/console/credential-test-queue';
import type { CredentialPool } from '@/components/console/providers/use-credential-pool';
import type {
  CredentialTestQueueControls,
} from '@/components/console/providers/use-credential-test-queue';
import type {
  CredentialProbeResult,
  CredentialPublic,
  CredentialTestOutcome,
} from '@/components/console/types';

/** Above this many keys, a one-by-one run asks for confirmation first (RV-14). */
export const SEQUENTIAL_CONFIRM_THRESHOLD = 100;

/** Whether a run of `count` keys in `mode` must be confirmed before it starts. */
export function needsSequentialConfirmation(mode: QueueMode, count: number): boolean {
  return mode === 'sequential' && count > SEQUENTIAL_CONFIRM_THRESHOLD;
}

export type SequentialChoice = 'sequential' | 'parallel' | 'cancel';

export interface TestRunner {
  concurrency: number;
  setConcurrency: (value: number) => void;
  /** Keys waiting for the one-by-one confirmation, or `null`. */
  prompt: readonly string[] | null;
  answerPrompt: (choice: SequentialChoice) => void;
  /** Running count while the whole view is being walked before a run, else `null`. */
  collecting: number | null;
  testAll: (mode: QueueMode) => Promise<void>;
  testSelected: (mode: QueueMode) => void;
  testIds: (ids: readonly string[], mode?: QueueMode) => void;
  retryFailed: () => void;
  testOne: (credential: CredentialPublic) => Promise<void>;
}

type TestIds = (ids: readonly string[], mode?: QueueMode) => void;

/** "Test all": walk every page of the view, keep the enabled keys, then run them. */
function useTestAll(collectView: CredentialPool['collectView'], testIds: TestIds) {
  const toast = useToast();
  const [collecting, setCollecting] = useState<number | null>(null);
  const testAll = useCallback(
    async (mode: QueueMode) => {
      setCollecting(0);
      try {
        const keys = await collectView(setCollecting);
        if (keys === null) return;
        const ids = keys.filter((key) => key.enabled).map((key) => key.id);
        if (ids.length === 0) toast.push({ title: NO_ENABLED_TO_TEST, tone: 'info' });
        else testIds(ids, mode);
      } catch (error) {
        toast.push({
          title: 'Could not list the keys',
          description: describeApiFailure(error),
          tone: 'danger',
        });
      } finally {
        setCollecting(null);
      }
    },
    [collectView, testIds, toast],
  );
  return { collecting, testAll };
}

/** The row's own Test button: one probe, reported by toast. */
function useSingleTest(probeOne: (id: string) => Promise<CredentialTestOutcome>) {
  const toast = useToast();
  return useCallback(
    async (credential: CredentialPublic) => {
      try {
        const { result } = await probeOne(credential.id);
        toast.push({
          title: titleFor(result),
          description: `${credential.label}: ${result.message}`,
          tone: result.ok ? 'success' : result.inconclusive ? 'info' : 'danger',
        });
      } catch (error) {
        toast.push({
          title: 'Test did not run',
          description: describeApiFailure(error),
          tone: 'danger',
        });
      }
    },
    [probeOne, toast],
  );
}

/**
 * "Key failed" hides the one failure an operator can act on: a key that is fine but has no
 * credit left reads as its own headline.
 */
function titleFor(result: CredentialProbeResult): string {
  if (result.ok) return 'Key works';
  if (result.inconclusive) return 'Could not verify';
  if (result.health === 'exhausted') return NO_CREDIT_TOAST_TITLE;
  return 'Key failed';
}

/**
 * The entry points of every "Test" button, in one place: where the ids come from (a row,
 * the selection, the whole filtered view, the keys just imported), the long-run
 * confirmation, and the toast for a single probe.
 */
export function useTestRunner(
  pool: CredentialPool,
  queue: CredentialTestQueueControls,
): TestRunner {
  const [concurrency, setConcurrency] = useState(TEST_CONCURRENCY_DEFAULT);
  const [prompt, setPrompt] = useState<readonly string[] | null>(null);
  const { start, view } = queue;
  const { selected } = pool;

  const testIds = useCallback<TestIds>(
    (ids, mode = 'sequential') => {
      if (needsSequentialConfirmation(mode, ids.length)) setPrompt(ids);
      else start(ids, mode, concurrency);
    },
    [start, concurrency],
  );
  const { collecting, testAll } = useTestAll(pool.collectView, testIds);
  const testOne = useSingleTest(queue.testOne);

  const testSelected = useCallback(
    (mode: QueueMode) => {
      testIds([...selected], mode);
    },
    [selected, testIds],
  );

  const answerPrompt = useCallback(
    (choice: SequentialChoice) => {
      const ids = prompt;
      setPrompt(null);
      if (ids === null || choice === 'cancel') return;
      start(ids, choice, concurrency);
    },
    [prompt, start, concurrency],
  );

  const retryFailed = useCallback(() => {
    const failed = view.summary?.failedIds ?? [];
    if (failed.length > 0) start(failed, view.mode, view.concurrency);
  }, [view, start]);

  return {
    concurrency,
    setConcurrency,
    prompt,
    answerPrompt,
    collecting,
    testAll,
    testSelected,
    testIds,
    retryFailed,
    testOne,
  };
}
