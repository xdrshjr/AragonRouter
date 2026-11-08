'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { testCredential } from '@/components/console/api';
import {
  createTestQueue,
  type QueueItemEvent,
  type QueueItemState,
  type QueueMode,
  type QueueProgress,
  type QueueSummary,
  type TestQueue,
} from '@/components/console/credential-test-queue';
import type {
  CredentialProbeResult,
  CredentialPublic,
  CredentialTestOutcome,
} from '@/components/console/types';

/** Progress is flushed to React at most this often, however fast probes finish. */
const FLUSH_INTERVAL_MS = 100;

export type QueuePhase = 'idle' | 'running' | 'finished';

/** Keys that are waiting or being probed right now; finished keys leave the map. */
export type ActiveRowStates = ReadonlyMap<string, 'queued' | 'testing'>;

export interface QueueView {
  phase: QueuePhase;
  mode: QueueMode;
  concurrency: number;
  progress: QueueProgress;
  summary: QueueSummary | null;
}

const EMPTY_PROGRESS: QueueProgress = {
  done: 0,
  total: 0,
  ok: 0,
  failed: 0,
  inconclusive: 0,
  noCredit: 0,
};
const NO_ACTIVE: ActiveRowStates = new Map();

const IDLE_VIEW: QueueView = {
  phase: 'idle',
  mode: 'sequential',
  concurrency: 1,
  progress: EMPTY_PROGRESS,
  summary: null,
};

/** Fold a batch of queue events into the map of keys still waiting or running. */
export function applyActiveEvents(
  current: ActiveRowStates,
  events: readonly QueueItemEvent[],
): ActiveRowStates {
  if (events.length === 0) return current;
  const next = new Map(current);
  for (const event of events) {
    const state: QueueItemState = event.state;
    if (state === 'queued' || state === 'testing') next.set(event.id, state);
    else next.delete(event.id);
  }
  return next;
}

interface Pending {
  events: QueueItemEvent[];
  credentials: CredentialPublic[];
  results: Array<[string, CredentialProbeResult]>;
  timer: ReturnType<typeof setTimeout> | null;
}

interface EventBuffer {
  activeStates: ActiveRowStates;
  latestResults: ReadonlyMap<string, CredentialProbeResult>;
  pending: MutableRefObject<Pending>;
  /** Apply everything buffered so far, now. */
  flush: () => void;
  /** Apply the buffer within one flush interval. */
  schedule: () => void;
  /** Drop any timer (unmount). */
  discard: () => void;
}

/**
 * Probe answers arrive one by one, possibly dozens a second; each would re-render the
 * table. They are buffered here and applied together every 100 ms instead.
 */
function useEventBuffer(
  onCredentials: (credentials: readonly CredentialPublic[]) => void,
): EventBuffer {
  const [activeStates, setActiveStates] = useState<ActiveRowStates>(NO_ACTIVE);
  const [latestResults, setLatestResults] = useState<ReadonlyMap<string, CredentialProbeResult>>(
    new Map(),
  );
  const pending = useRef<Pending>({ events: [], credentials: [], results: [], timer: null });
  const onCredentialsRef = useRef(onCredentials);
  onCredentialsRef.current = onCredentials;

  const discard = useCallback(() => {
    const current = pending.current;
    if (current.timer !== null) clearTimeout(current.timer);
    current.timer = null;
  }, []);

  const flush = useCallback(() => {
    discard();
    const { events, credentials, results } = pending.current;
    pending.current.events = [];
    pending.current.credentials = [];
    pending.current.results = [];
    if (events.length > 0) setActiveStates((current) => applyActiveEvents(current, events));
    if (credentials.length > 0) onCredentialsRef.current(credentials);
    if (results.length > 0) setLatestResults((current) => new Map([...current, ...results]));
  }, [discard]);

  const schedule = useCallback(() => {
    if (pending.current.timer === null) {
      pending.current.timer = setTimeout(flush, FLUSH_INTERVAL_MS);
    }
  }, [flush]);

  return { activeStates, latestResults, pending, flush, schedule, discard };
}

export interface CredentialTestQueueControls {
  view: QueueView;
  activeStates: ActiveRowStates;
  /** The newest probe answer per key, kept for the "Inconclusive" marker. */
  latestResults: ReadonlyMap<string, CredentialProbeResult>;
  start: (ids: readonly string[], mode: QueueMode, concurrency: number) => void;
  /** Probe one key outside the queue (the row's own Test button); rejects on a failed request. */
  testOne: (id: string) => Promise<CredentialTestOutcome>;
  cancel: () => void;
  dismiss: () => void;
}

/** Put a finished probe's answer where the next flush will apply it to the table. */
function recorder(buffer: EventBuffer): (outcome: CredentialTestOutcome) => void {
  return (outcome) => {
    buffer.pending.current.credentials.push(outcome.credential);
    buffer.pending.current.results.push([outcome.credential.id, outcome.result]);
  };
}

interface BatchRun {
  view: QueueView;
  start: CredentialTestQueueControls['start'];
  cancel: () => void;
  dismiss: () => void;
}

/** A batch run: builds the scheduler, mirrors its progress into `view`, ends with a summary. */
function useBatchRun(providerId: string, buffer: EventBuffer): BatchRun {
  const [view, setView] = useState<QueueView>(IDLE_VIEW);
  const queueRef = useRef<TestQueue | null>(null);
  const { pending, flush, schedule } = buffer;

  const start = useCallback(
    (ids: readonly string[], mode: QueueMode, concurrency: number) => {
      if (queueRef.current?.running || ids.length === 0) return;
      const record = recorder(buffer);
      const queue = createTestQueue({
        mode,
        concurrency,
        run: async (id, signal) => {
          const outcome = await testCredential(providerId, id, signal);
          record(outcome);
          return outcome.result;
        },
        onItem: (event) => {
          pending.current.events.push(event);
          schedule();
        },
        onProgress: (progress) => setView((current) => ({ ...current, progress })),
      });
      queueRef.current = queue;
      const progress = { ...EMPTY_PROGRESS, total: new Set(ids).size };
      setView({ phase: 'running', mode, concurrency, progress, summary: null });
      void queue.start(ids).then((summary) => {
        flush();
        queueRef.current = null;
        setView((current) => ({ ...current, phase: 'finished', progress: summary, summary }));
      });
    },
    // `buffer` is rebuilt every render; only its stable members matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providerId, pending, flush, schedule],
  );

  const cancel = useCallback(() => {
    queueRef.current?.cancel();
  }, []);
  const dismiss = useCallback(() => {
    setView(IDLE_VIEW);
  }, []);

  // Leaving the page, or switching provider, stops the run.
  useEffect(
    () => () => {
      queueRef.current?.cancel();
    },
    [providerId],
  );

  return { view, start, cancel, dismiss };
}

/** The row's own Test button: one probe, with the "Testing" overlay while it runs. */
function useSingleProbe(providerId: string, buffer: EventBuffer) {
  const { pending, flush } = buffer;
  return useCallback(
    async (id: string) => {
      pending.current.events.push({ id, state: 'testing' });
      flush();
      try {
        const outcome = await testCredential(providerId, id);
        recorder(buffer)(outcome);
        return outcome;
      } finally {
        // Any settled state clears the "Testing" overlay; the answer is on the row itself.
        pending.current.events.push({ id, state: 'skipped' });
        flush();
      }
    },
    // `buffer` is rebuilt every render; only its stable members matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providerId, pending, flush],
  );
}

/**
 * Connects the pure scheduler to React.
 *
 * Leaving the page (unmount) or switching provider cancels the run, so no request outlives
 * the screen.
 */
export function useCredentialTestQueue(
  providerId: string,
  onCredentials: (credentials: readonly CredentialPublic[]) => void,
): CredentialTestQueueControls {
  const buffer = useEventBuffer(onCredentials);
  const batch = useBatchRun(providerId, buffer);
  const testOne = useSingleProbe(providerId, buffer);
  const { discard } = buffer;

  // Buffered writes of a screen that is gone must not fire.
  useEffect(() => discard, [discard]);

  const { activeStates, latestResults } = buffer;
  const { view, start, cancel, dismiss } = batch;
  return useMemo(
    () => ({ view, activeStates, latestResults, start, testOne, cancel, dismiss }),
    [view, activeStates, latestResults, start, testOne, cancel, dismiss],
  );
}
