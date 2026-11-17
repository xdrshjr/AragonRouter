/**
 * The poll loop of one video job, kept free of React so its timing rules are testable.
 *
 * A job is read every 2 s at first and the gap grows by one second per poll that brought
 * nothing new, up to 5 s (spec 9.3). Polling stops for good on a terminal status, pauses while
 * the page is hidden (a background tab has nobody to show progress to) and resumes with an
 * immediate read when it comes back. A read that keeps failing ends the loop instead of
 * hammering a server that is down, and says so through `onGiveUp`.
 */

import { ApiError } from '@/components/console/api';
import type { JobDto } from '@/components/console/capability-types';
import { isTerminalStatus } from '@/components/console/media/studio-state';

/** Gap before the first poll, and after any poll that found the job moved. */
export const POLL_FIRST_MS = 2000;
/** The gap never grows beyond this. */
export const POLL_MAX_MS = 5000;
/** How much the gap grows per poll that found nothing new. */
export const POLL_BACKOFF_STEP_MS = 1000;
/** Consecutive failed reads after which the loop gives up. */
export const POLL_MAX_FAILURES = 5;

/** The gap before the next poll, after `unchangedPolls` polls that brought nothing new. */
export function nextPollDelayMs(unchangedPolls: number): number {
  const steps = Number.isFinite(unchangedPolls) ? Math.max(0, Math.trunc(unchangedPolls)) : 0;
  return Math.min(POLL_MAX_MS, POLL_FIRST_MS + steps * POLL_BACKOFF_STEP_MS);
}

/** Whether a poll brought news: a new status or phase is worth reading again quickly. */
export function hasJobMoved(previous: JobDto, next: JobDto): boolean {
  return previous.status !== next.status || previous.phase !== next.phase;
}

/** An answer that no later read will change: the session is gone or the job is not ours. */
export function isFatalPollError(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

/** The timer pair, injectable so a test drives time by hand. */
export interface PollTimers {
  set: (callback: () => void, delayMs: number) => unknown;
  clear: (handle: unknown) => void;
}

const BROWSER_TIMERS: PollTimers = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface JobPollerOptions {
  /** The job as the caller last saw it. */
  job: JobDto;
  fetchJob: (signal: AbortSignal) => Promise<JobDto>;
  onJob: (job: JobDto) => void;
  onGiveUp: (error: unknown) => void;
  isHidden: () => boolean;
  timers?: PollTimers;
}

export interface JobPoller {
  start: () => void;
  stop: () => void;
  /** Tell the loop the page became hidden or visible. */
  setHidden: (hidden: boolean) => void;
}

/** The loop's state and transitions; `createJobPoller` is the public face of it. */
class JobPollLoop implements JobPoller {
  private latest: JobDto;
  private unchanged = 0;
  private failures = 0;
  private isStopped = false;
  private timer: unknown = null;
  private controller: AbortController | null = null;
  private readonly timers: PollTimers;

  constructor(private readonly options: JobPollerOptions) {
    this.latest = options.job;
    this.timers = options.timers ?? BROWSER_TIMERS;
  }

  start = (): void => {
    if (isTerminalStatus(this.latest.status)) return;
    this.arm(POLL_FIRST_MS);
  };

  stop = (): void => {
    this.isStopped = true;
    this.disarm();
    this.controller?.abort();
  };

  setHidden = (hidden: boolean): void => {
    if (this.isStopped) return;
    if (hidden) {
      this.disarm();
      return;
    }
    // Back on screen: read now, then continue from the fast gap.
    if (this.timer === null && this.controller === null) {
      this.unchanged = 0;
      this.arm(0);
    }
  };

  private disarm(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private arm(delayMs: number): void {
    this.disarm();
    if (this.isStopped || this.options.isHidden()) return;
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.poll();
    }, delayMs);
  }

  private accept(next: JobDto): void {
    this.unchanged = hasJobMoved(this.latest, next) ? 0 : this.unchanged + 1;
    this.failures = 0;
    this.latest = next;
    this.options.onJob(next);
    if (isTerminalStatus(next.status)) this.stop();
    else this.arm(nextPollDelayMs(this.unchanged));
  }

  private reject(error: unknown): void {
    this.failures += 1;
    if (isFatalPollError(error) || this.failures >= POLL_MAX_FAILURES) {
      this.stop();
      this.options.onGiveUp(error);
      return;
    }
    this.arm(nextPollDelayMs(this.failures));
  }

  private async poll(): Promise<void> {
    if (this.isStopped) return;
    const own = new AbortController();
    this.controller = own;
    try {
      const next = await this.options.fetchJob(own.signal);
      if (!this.isStopped && !own.signal.aborted) this.accept(next);
    } catch (error) {
      if (!this.isStopped && !own.signal.aborted) this.reject(error);
    } finally {
      if (this.controller === own) this.controller = null;
    }
  }
}

/** Build the loop for one job. Nothing runs until `start()`. */
export function createJobPoller(options: JobPollerOptions): JobPoller {
  return new JobPollLoop(options);
}
