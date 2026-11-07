import { isAbortError, isUnauthorized } from '@/components/console/api';
import type { AirportNodeProbe } from '@/components/console/api';

/**
 * Batch node tester: a small scheduler with no React and no network of its own.
 *
 * The caller supplies `run(nodeId, signal)`; the queue decides *when* it is called, exactly
 * like `credential-test-queue.ts` does for the key pool. The concurrency is fixed at
 * {@link NODE_TEST_CONCURRENCY} (3): a node test opens a real tunnel, so three at a time is
 * the point where a 48-node airport is finished quickly without the gateway looking like it
 * is attacking the subscription's hosts. `cancel()` stops new work and aborts what is in
 * flight. One failing node never stops the queue, but an expired session (401) does: every
 * later probe would fail the same way.
 */

/** Node tests in flight at once. */
export const NODE_TEST_CONCURRENCY = 3;

export type NodeTestItemState = 'queued' | 'testing' | 'ok' | 'failed' | 'skipped';

export interface NodeTestItemEvent {
  nodeId: string;
  state: NodeTestItemState;
  /** The probe answer of a finished node. */
  result?: AirportNodeProbe;
  /** Why a node `failed` without an answer (network, a test already running, ...). */
  error?: string;
}

export interface NodeTestProgress {
  done: number;
  total: number;
  ok: number;
  failed: number;
}

export interface NodeTestSummary extends NodeTestProgress {
  cancelled: boolean;
  /** Set when the run was stopped because the session ended. */
  stoppedBySession: boolean;
  failedIds: string[];
  skippedIds: string[];
}

export interface NodeTestQueueOptions {
  run: (nodeId: string, signal: AbortSignal) => Promise<AirportNodeProbe>;
  onItem?: (event: NodeTestItemEvent) => void;
  onProgress?: (progress: NodeTestProgress) => void;
  /** Failures that make every further probe pointless; defaults to a 401. */
  isFatal?: (error: unknown) => boolean;
  /** In-flight ceiling; defaults to (and is clamped at) {@link NODE_TEST_CONCURRENCY}. */
  concurrency?: number;
}

export interface NodeTestQueue {
  start: (nodeIds: readonly string[]) => Promise<NodeTestSummary>;
  cancel: () => void;
  readonly running: boolean;
}

/** The number of workers a run uses: never below one, never above the cap. */
export function resolveNodeConcurrency(requested?: number): number {
  const wanted = Number.isFinite(requested) ? Math.trunc(requested as number) : 0;
  return Math.min(Math.max(wanted, 1), NODE_TEST_CONCURRENCY);
}

function describeFailure(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return 'The node test could not be completed.';
}

/** The per-run bookkeeping; one instance per `start()`. */
class NodeRun {
  readonly controller = new AbortController();
  readonly ids: readonly string[];
  readonly progress: NodeTestProgress;
  readonly failedIds: string[] = [];
  readonly skippedIds: string[] = [];
  cancelled = false;
  stoppedBySession = false;
  private cursor = 0;

  constructor(
    ids: readonly string[],
    private readonly options: NodeTestQueueOptions,
  ) {
    this.ids = ids;
    this.progress = { done: 0, total: ids.length, ok: 0, failed: 0 };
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

  /** Mark every node that never got a verdict as skipped (after a cancel or a stop). */
  skipRemaining(): void {
    while (this.cursor < this.ids.length) {
      const id = this.ids[this.cursor];
      this.cursor += 1;
      if (id !== undefined) this.skip(id);
    }
  }

  skip(nodeId: string): void {
    this.skippedIds.push(nodeId);
    this.options.onItem?.({ nodeId, state: 'skipped' });
  }

  emit(event: NodeTestItemEvent): void {
    this.options.onItem?.(event);
  }

  /** Count a finished node and publish the new totals. */
  settle(event: NodeTestItemEvent): void {
    if (event.state === 'ok') this.progress.ok += 1;
    if (event.state === 'failed') {
      this.progress.failed += 1;
      this.failedIds.push(event.nodeId);
    }
    this.progress.done += 1;
    this.emit(event);
    this.options.onProgress?.({ ...this.progress });
  }
}

async function probeOne(nodeId: string, run: NodeRun, options: NodeTestQueueOptions): Promise<void> {
  const isFatal = options.isFatal ?? isUnauthorized;
  run.emit({ nodeId, state: 'testing' });
  try {
    // An answer that still arrives after a cancel is real information about the node.
    const result = await options.run(nodeId, run.controller.signal);
    run.settle({ nodeId, state: result.ok ? 'ok' : 'failed', result });
  } catch (error) {
    if (isFatal(error)) {
      run.stoppedBySession = true;
      run.controller.abort();
      run.skip(nodeId);
      return;
    }
    if (run.stopped || isAbortError(error)) {
      run.skip(nodeId);
      return;
    }
    run.settle({ nodeId, state: 'failed', error: describeFailure(error) });
  }
}

/** Build a reusable queue. Each `start()` is an independent run; two may not overlap. */
export function createNodeTestQueue(options: NodeTestQueueOptions): NodeTestQueue {
  let current: NodeRun | null = null;

  async function start(nodeIds: readonly string[]): Promise<NodeTestSummary> {
    if (current !== null) throw new Error('A node test run is already in progress.');
    const unique = Array.from(new Set(nodeIds));
    const run = new NodeRun(unique, options);
    current = run;
    unique.forEach((nodeId) => {
      run.emit({ nodeId, state: 'queued' });
    });
    options.onProgress?.({ ...run.progress });
    const workers = Math.min(resolveNodeConcurrency(options.concurrency), unique.length);
    try {
      await Promise.all(
        Array.from({ length: workers }, async () => {
          for (let nodeId = run.nextId(); nodeId !== null; nodeId = run.nextId()) {
            await probeOne(nodeId, run, options);
          }
        }),
      );
      run.skipRemaining();
    } finally {
      current = null;
    }
    return {
      ...run.progress,
      cancelled: run.cancelled,
      stoppedBySession: run.stoppedBySession,
      failedIds: run.failedIds,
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
