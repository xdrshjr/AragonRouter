/**
 * The poll loop of a video job (spec 9.3): 2 s backing off to 5 s, paused while the tab is
 * hidden, stopped on a terminal status, given up after repeated failures. Time is driven by
 * hand with fake timers, so the gaps are asserted exactly.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/components/console/api';
import type { JobDto } from '@/components/console/capability-types';
import {
  POLL_BACKOFF_STEP_MS,
  POLL_FIRST_MS,
  POLL_MAX_FAILURES,
  POLL_MAX_MS,
  createJobPoller,
  hasJobMoved,
  isFatalPollError,
  nextPollDelayMs,
} from '@/components/console/media/job-poller';
import { jobFixture } from './support/fixtures';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the backoff schedule', () => {
  it('starts at 2 s, grows one second per quiet poll and stops at 5 s', () => {
    expect(POLL_FIRST_MS).toBe(2000);
    expect(POLL_MAX_MS).toBe(5000);
    expect(POLL_BACKOFF_STEP_MS).toBe(1000);
    expect([0, 1, 2, 3, 4, 10, 1000].map(nextPollDelayMs)).toEqual([
      2000, 3000, 4000, 5000, 5000, 5000, 5000,
    ]);
  });

  it('treats a nonsense count as the first poll', () => {
    expect(nextPollDelayMs(-4)).toBe(2000);
    expect(nextPollDelayMs(Number.NaN)).toBe(2000);
  });

  it('calls a job moved only when its status or phase changed', () => {
    const running = jobFixture({ status: 'running', phase: 'generating' });
    expect(hasJobMoved(running, { ...running, updatedAt: running.updatedAt + 1 })).toBe(false);
    expect(hasJobMoved(running, { ...running, phase: 'downloading' })).toBe(true);
    expect(hasJobMoved(running, { ...running, status: 'succeeded' })).toBe(true);
  });

  it('calls an answer fatal only for a dead session or a job that is not the caller', () => {
    for (const status of [401, 403, 404]) {
      expect(isFatalPollError(new ApiError('x', status))).toBe(true);
    }
    expect(isFatalPollError(new ApiError('x', 500))).toBe(false);
    expect(isFatalPollError(new ApiError('x', 0, 'network'))).toBe(false);
    expect(isFatalPollError(new Error('boom'))).toBe(false);
  });
});

interface Harness {
  fetchJob: ReturnType<typeof vi.fn>;
  onJob: ReturnType<typeof vi.fn>;
  onGiveUp: ReturnType<typeof vi.fn>;
  setHidden: (hidden: boolean) => void;
  isHidden: () => boolean;
}

function harness(initialHidden = false): Harness {
  let hidden = initialHidden;
  return {
    fetchJob: vi.fn(),
    onJob: vi.fn(),
    onGiveUp: vi.fn(),
    setHidden: (value) => {
      hidden = value;
    },
    isHidden: () => hidden,
  };
}

function start(h: Harness, job: JobDto = jobFixture()) {
  const poller = createJobPoller({
    job,
    fetchJob: h.fetchJob as (signal: AbortSignal) => Promise<JobDto>,
    onJob: h.onJob as (job: JobDto) => void,
    onGiveUp: h.onGiveUp as (error: unknown) => void,
    isHidden: h.isHidden,
  });
  poller.start();
  return poller;
}

describe('the poll loop', () => {
  it('waits 2 s before the first read', async () => {
    const h = harness();
    h.fetchJob.mockResolvedValue(jobFixture());
    start(h);
    await vi.advanceTimersByTimeAsync(1999);
    expect(h.fetchJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);
  });

  it('backs off 3 s, 4 s, 5 s, 5 s while nothing changes', async () => {
    const h = harness();
    h.fetchJob.mockResolvedValue(jobFixture());
    start(h);
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);
    for (const [gap, calls] of [[3000, 2], [4000, 3], [5000, 4], [5000, 5]] as const) {
      await vi.advanceTimersByTimeAsync(gap - 1);
      expect(h.fetchJob).toHaveBeenCalledTimes(calls - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.fetchJob).toHaveBeenCalledTimes(calls);
    }
  });

  it('goes back to the fast gap when the job moved', async () => {
    const h = harness();
    h.fetchJob
      .mockResolvedValueOnce(jobFixture())
      .mockResolvedValueOnce(jobFixture())
      .mockResolvedValueOnce(jobFixture({ phase: 'downloading' }))
      .mockResolvedValue(jobFixture({ phase: 'downloading' }));
    start(h);
    await vi.advanceTimersByTimeAsync(2000 + 3000 + 4000);
    expect(h.fetchJob).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1999);
    expect(h.fetchJob).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetchJob).toHaveBeenCalledTimes(4);
  });

  it('reports every fresher copy and stops for good on a terminal status', async () => {
    const h = harness();
    const done = jobFixture({ status: 'succeeded', phase: 'ready', finishedAt: 1 });
    h.fetchJob.mockResolvedValueOnce(jobFixture({ phase: 'downloading' })).mockResolvedValue(done);
    start(h);
    await vi.advanceTimersByTimeAsync(2000 + 2000 + 60_000);
    expect(h.onJob).toHaveBeenCalledTimes(2);
    expect(h.onJob).toHaveBeenLastCalledWith(done);
    expect(h.fetchJob).toHaveBeenCalledTimes(2);
  });

  it('does not even start for a job that already finished', async () => {
    const h = harness();
    start(h, jobFixture({ status: 'failed' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchJob).not.toHaveBeenCalled();
  });
});

describe('pausing while the page is hidden', () => {
  it('never polls while hidden from the start', async () => {
    const h = harness(true);
    start(h);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchJob).not.toHaveBeenCalled();
  });

  it('cancels the pending poll when the page hides and reads at once when it returns', async () => {
    const h = harness();
    h.fetchJob.mockResolvedValue(jobFixture());
    const poller = start(h);
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);

    h.setHidden(true);
    poller.setHidden(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);

    h.setHidden(false);
    poller.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchJob).toHaveBeenCalledTimes(2);
  });

  it('does not re-arm after an in-flight read that finished while hidden', async () => {
    const h = harness();
    let release: (job: JobDto) => void = () => undefined;
    h.fetchJob.mockImplementationOnce(
      () => new Promise<JobDto>((resolve) => {
        release = resolve;
      }),
    );
    const poller = start(h);
    await vi.advanceTimersByTimeAsync(2000);
    h.setHidden(true);
    poller.setHidden(true);
    release(jobFixture());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);
    expect(h.onJob).toHaveBeenCalledTimes(1);
  });

  it('ignores visibility changes once stopped', async () => {
    const h = harness();
    const poller = start(h);
    poller.stop();
    poller.setHidden(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchJob).not.toHaveBeenCalled();
  });
});

describe('failures', () => {
  it('keeps polling through a transient failure and clears the count on success', async () => {
    const h = harness();
    h.fetchJob
      .mockRejectedValueOnce(new ApiError('x', 503))
      .mockResolvedValue(jobFixture());
    start(h);
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.fetchJob).toHaveBeenCalledTimes(1);
    expect(h.onGiveUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.fetchJob).toHaveBeenCalledTimes(2);
    expect(h.onJob).toHaveBeenCalledTimes(1);
  });

  it('gives up after the allowed number of consecutive failures', async () => {
    const h = harness();
    h.fetchJob.mockRejectedValue(new ApiError('x', 0, 'network'));
    start(h);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.fetchJob).toHaveBeenCalledTimes(POLL_MAX_FAILURES);
    expect(h.onGiveUp).toHaveBeenCalledTimes(1);
  });

  it('gives up at once on a dead session or a job that is not the caller', async () => {
    for (const status of [401, 404]) {
      const h = harness();
      h.fetchJob.mockRejectedValue(new ApiError('x', status));
      start(h);
      await vi.advanceTimersByTimeAsync(2000);
      expect(h.onGiveUp).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.fetchJob).toHaveBeenCalledTimes(1);
    }
  });

  it('aborts the read in flight and ignores its answer after stop()', async () => {
    const h = harness();
    let signal: AbortSignal | null = null;
    let release: (job: JobDto) => void = () => undefined;
    h.fetchJob.mockImplementationOnce((own: AbortSignal) => {
      signal = own;
      return new Promise<JobDto>((resolve) => {
        release = resolve;
      });
    });
    const poller = start(h);
    await vi.advanceTimersByTimeAsync(2000);
    poller.stop();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    release(jobFixture({ status: 'succeeded' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.onJob).not.toHaveBeenCalled();
    expect(h.fetchJob).toHaveBeenCalledTimes(1);
  });
});
