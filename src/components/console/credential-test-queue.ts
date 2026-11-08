import { isAbortError, isUnauthorized } from '@/components/console/api';
import type { CredentialProbeResult } from '@/components/console/types';

/**
 * Batch key tester: a small scheduler with no React and no network of its own.
 *
 * The caller supplies `run(id, signal)`; the queue decides *when* it is called. `sequential`
 * keeps exactly one probe in flight, `parallel` keeps at most `concurrency` (hard cap
 * {@link TEST_CONCURRENCY_MAX}, so a thousand-key pool can never burst the provider).
 * `cancel()` stops new work and aborts what is in flight. One failing key never stops the
 * queue, but an expired session (401) does: every later probe would fail the same way.
 */

export type QueueMode = 'sequential' | 'parallel';

export type QueueItemState =
  | 'queued'
  | 'testing'
  | 'ok'
  | 'failed'
  | 'inconclusive'
  | 'skipped';

/** Hard ceiling on simultaneous probes. */
export const TEST_CONCURRENCY_MAX = 10;
export const TEST_CONCURRENCY_DEFAULT = 5;
/** The choices the UI offers for the parallel mode. */
export const TEST_CONCURRENCY_OPTIONS: readonly number[] = [3, 5, 10];

export interface QueueItemEvent {
  id: string;
  state: QueueItemState;
  /** The probe answer of a finished key. */
  result?: CredentialProbeResult;
  /** Why a key `failed` without an answer (network, a probe already running, ...). */
  error?: string;
}

export interface QueueProgress {
  done: number;
  total: number;
  ok: number;
  failed: number;
  inconclusive: number;
  /**
   * Keys booked as out of credit. A subset of `failed`: it is the number an operator scans
   * a batch for ("how many of these keys are broke?"), not another bucket.
   */
  noCredit: number;
}

export interface QueueSummary extends QueueProgress {
  mode: QueueMode;
  cancelled: boolean;
  /** Set when the run was stopped because the session ended. */
  stoppedBySession: boolean;
  /** Every key that failed, including the ones that never got a verdict. */
  failedIds: string[];
  /**
   * The subset that was actually judged failed by a probe.
   *
   * This - and only this - is the scope of "delete the failed keys". A key whose probe
   * request failed (network error, a probe already running, an expired session) lands in
   * `failedIds` without a verdict, and deleting it would throw away a key nobody tested.
   */
  decisiveFailedIds: string[];
  skippedIds: string[];
}

/**
 * True when the event carries a verdict, i.e. the probe really said "this key is bad".
 *
 * The verdict is only visible where the queue settles an item (`event.result`), which is
 * why the failed set has to be reduced during the run and never from a map of "latest
 * results" that outlives it.
 */
function isDecisiveFailure(event: QueueItemEvent): boolean {
  return (
    event.state === 'failed' && event.result !== undefined && !event.result.inconclusive
  );
}

/**
 * Ids of the keys a run judged failed - the only scope "delete failed" may use.
 *
 * @param events the events of one run (not of a whole session).
 */
export function decisiveFailures(events: readonly QueueItemEvent[]): string[] {
  return events.filter(isDecisiveFailure).map((event) => event.id);
}

export interface TestQueueOptions {
  run: (id: string, signal: AbortSignal) => Promise<CredentialProbeResult>;
  mode: QueueMode;
  /** Parallel mode only; clamped to 1..{@link TEST_CONCURRENCY_MAX}. */
  concurrency?: number;
  onItem?: (event: QueueItemEvent) => void;
  onProgress?: (progress: QueueProgress) => void;
  /** Failures that make every further probe pointless; defaults to a 401. */
  isFatal?: (error: unknown) => boolean;
}

export interface TestQueue {
  start: (ids: readonly string[]) => Promise<QueueSummary>;
  cancel: () => void;
  readonly running: boolean;
}

/** Probes in flight at once for a mode: always 1 when sequential, never above the cap. */
export function resolveConcurrency(mode: QueueMode, requested?: number): number {
  if (mode === 'sequential') return 1;
  const wanted = Number.isFinite(requested) ? Math.trunc(requested as number) : 0;
  const value = wanted >= 1 ? wanted : TEST_CONCURRENCY_DEFAULT;
  return Math.min(value, TEST_CONCURRENCY_MAX);
}

function describeFailure(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return 'The test could not be completed.';
}

/** The per-run bookkeeping; one instance per `start()`. */
class QueueRun {
  readonly controller = new AbortController();
  readonly ids: readonly string[];
  readonly progress: QueueProgress;
  readonly failedIds: string[] = [];
  /** Keys with a verdict; see {@link decisiveFailures}. Accumulated where it is visible. */
  readonly decisiveFailedIds: string[] = [];
  readonly skippedIds: string[] = [];
  cancelled = false;
  stoppedBySession = false;
  private cursor = 0;

  constructor(
    ids: readonly string[],
    private readonly options: TestQueueOptions,
  ) {
    this.ids = ids;
    this.progress = {
      done: 0,
      total: ids.length,
      ok: 0,
      failed: 0,
      inconclusive: 0,
      noCredit: 0,
    };
  }

  get stopped(): boolean {
    return this.cancelled || this.stoppedBySession;
  }

  nextId(): string | null {
    if (this.stopped || this.cursor >= this.ids.length) return null;
    const id = this.ids[this.cursor];
    this.cursor += 1;
    return id ?? null;
  }

  /** Mark every key that never got a verdict as skipped (after a cancel or a stop). */
  skipRemaining(): void {
    while (this.cursor < this.ids.length) {
      const id = this.ids[this.cursor];
      this.cursor += 1;
      if (id !== undefined) this.skip(id);
    }
  }

  skip(id: string): void {
    this.skippedIds.push(id);
    this.options.onItem?.({ id, state: 'skipped' });
  }

  emit(event: QueueItemEvent): void {
    this.options.onItem?.(event);
  }

  /** Count a finished key and publish the new totals. */
  settle(id: string, event: QueueItemEvent): void {
    if (event.state === 'ok') this.progress.ok += 1;
    if (event.state === 'inconclusive') this.progress.inconclusive += 1;
    if (event.state === 'failed') {
      this.progress.failed += 1;
      this.failedIds.push(id);
      // Reduced here, on the spot: a run-scoped set cannot be polluted by an earlier run.
      if (isDecisiveFailure(event)) this.decisiveFailedIds.push(id);
      // Whichever leg decided, `exhausted` is the reason an operator acts on first.
      if (event.result?.health === 'exhausted') this.progress.noCredit += 1;
    }
    this.progress.done += 1;
    this.emit(event);
    this.options.onProgress?.({ ...this.progress });
  }
}

function verdictOf(id: string, result: CredentialProbeResult): QueueItemEvent {
  if (result.inconclusive) return { id, state: 'inconclusive', result };
  return { id, state: result.ok ? 'ok' : 'failed', result };
}

async function probeOne(id: string, run: QueueRun, options: TestQueueOptions): Promise<void> {
  const isFatal = options.isFatal ?? isUnauthorized;
  run.emit({ id, state: 'testing' });
  try {
    // An answer that still arrives after a cancel is real information about the key.
    const result = await options.run(id, run.controller.signal);
    run.settle(id, verdictOf(id, result));
  } catch (error) {
    if (isFatal(error)) {
      run.stoppedBySession = true;
      run.controller.abort();
      return run.skip(id);
    }
    if (run.stopped || isAbortError(error)) return run.skip(id);
    run.settle(id, { id, state: 'failed', error: describeFailure(error) });
  }
}

/** Build a reusable queue. Each `start()` is an independent run; two may not overlap. */
export function createTestQueue(options: TestQueueOptions): TestQueue {
  let current: QueueRun | null = null;

  async function start(ids: readonly string[]): Promise<QueueSummary> {
    if (current !== null) throw new Error('A key test run is already in progress.');
    const unique = Array.from(new Set(ids));
    const run = new QueueRun(unique, options);
    current = run;
    unique.forEach((id) => {
      run.emit({ id, state: 'queued' });
    });
    options.onProgress?.({ ...run.progress });
    const workers = Math.min(resolveConcurrency(options.mode, options.concurrency), unique.length);
    try {
      await Promise.all(
        Array.from({ length: workers }, async () => {
          for (let id = run.nextId(); id !== null; id = run.nextId()) {
            await probeOne(id, run, options);
          }
        }),
      );
      run.skipRemaining();
    } finally {
      current = null;
    }
    return {
      ...run.progress,
      mode: options.mode,
      cancelled: run.cancelled,
      stoppedBySession: run.stoppedBySession,
      failedIds: run.failedIds,
      decisiveFailedIds: run.decisiveFailedIds,
      skippedIds: run.skippedIds,
    };
  }

  function cancel(): void {
    if (current === null) return;
    current.cancelled = true;
    current.controller.abort();
  }

  return {
    start,
    cancel,
    get running() {
      return current !== null;
    },
  };
}
