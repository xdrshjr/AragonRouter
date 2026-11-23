import { getAgentQueueConcurrency } from '@/lib/env';
import { AGENT_LIMITS } from '@/lib/agent/limits';

export type JobDropReason = 'queue_full' | 'stale';

export interface AgentJob {
  kind: 'reflection' | 'learn' | 'intake';
  userId: string;
  run: () => Promise<void>;
  /** Called when the job is discarded before it started (the caller refunds its quota). */
  onDrop?: (reason: JobDropReason) => void;
  /** Epoch ms of submission; defaults to now. */
  enqueuedAt?: number;
}

export interface QueueOptions {
  capacity?: number;
  /** A fixed number, or a function read on every scheduling pass. */
  concurrency?: number | (() => number);
  jobTimeoutMs?: number;
  staleMs?: number;
  clock?: () => number;
}

/**
 * Bounded in-process FIFO for model jobs only (reviews and learning; spec 5.11.1). Never
 * throws into the caller, never retries, drops the oldest `learn` and then the oldest
 * `reflection` when full, and abandons reviews and triage jobs that waited longer than `staleMs`.
 */
export class AgentJobQueue {
  private readonly waiting: AgentJob[] = [];
  private running = 0;
  private idlers: Array<() => void> = [];
  private readonly capacity: number;
  private readonly concurrency: () => number;
  private readonly jobTimeoutMs: number;
  private readonly staleMs: number;
  private readonly clock: () => number;

  constructor(options: QueueOptions = {}) {
    this.capacity = options.capacity ?? AGENT_LIMITS.queueCap;
    const configured = options.concurrency;
    this.concurrency =
      typeof configured === 'number' ? () => configured : (configured ?? getAgentQueueConcurrency);
    this.jobTimeoutMs = options.jobTimeoutMs ?? AGENT_LIMITS.jobTimeoutMs;
    this.staleMs = options.staleMs ?? AGENT_LIMITS.reviewStaleMs;
    this.clock = options.clock ?? Date.now;
  }

  /** Queue a job; `false` only when the queue has no capacity at all. */
  enqueue(job: AgentJob): boolean {
    if (this.capacity <= 0) return false;
    while (this.waiting.length >= this.capacity) this.evictOne();
    this.waiting.push({ ...job, enqueuedAt: job.enqueuedAt ?? this.clock() });
    this.pump();
    return true;
  }

  private evictOne(): void {
    const index = this.waiting.findIndex((job) => job.kind === 'learn');
    const victim = this.waiting.splice(index >= 0 ? index : 0, 1)[0];
    this.notifyDrop(victim, 'queue_full');
  }

  private notifyDrop(job: AgentJob | undefined, reason: JobDropReason): void {
    try {
      job?.onDrop?.(reason);
    } catch (error) {
      console.error('[agent] job drop handler failed:', describe(error));
    }
  }

  private pump(): void {
    while (this.running < Math.max(1, this.concurrency()) && this.waiting.length > 0) {
      const job = this.waiting.shift() as AgentJob;
      const waited = this.clock() - (job.enqueuedAt ?? this.clock());
      if (job.kind !== 'learn' && waited > this.staleMs) {
        this.notifyDrop(job, 'stale');
        continue;
      }
      this.start(job);
    }
    this.releaseIdlers();
  }

  private start(job: AgentJob): void {
    this.running += 1;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      this.running -= 1;
      this.pump();
    };
    // The timeout frees the slot; the late job keeps running but can no longer block others.
    const timer = setTimeout(release, this.jobTimeoutMs);
    timer.unref?.();
    Promise.resolve()
      .then(job.run)
      .catch((error: unknown) => console.error('[agent] job failed:', describe(error)))
      .finally(release);
  }

  private releaseIdlers(): void {
    if (this.running > 0 || this.waiting.length > 0) return;
    const pending = this.idlers;
    this.idlers = [];
    for (const resolve of pending) resolve();
  }

  /** Resolves once nothing is running or waiting (tests). */
  idle(): Promise<void> {
    if (this.running === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idlers.push(resolve));
  }

  get depth(): number {
    return this.waiting.length;
  }

  get active(): number {
    return this.running;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let shared = new AgentJobQueue();

export function agentQueue(): AgentJobQueue {
  return shared;
}

export function resetAgentQueueForTests(queue: AgentJobQueue = new AgentJobQueue()): AgentJobQueue {
  shared = queue;
  return shared;
}
