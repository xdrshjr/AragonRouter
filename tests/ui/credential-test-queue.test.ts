import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import {
  TEST_CONCURRENCY_DEFAULT,
  TEST_CONCURRENCY_MAX,
  createTestQueue,
  resolveConcurrency,
  type QueueItemEvent,
  type QueueMode,
  type QueueProgress,
} from '@/components/console/credential-test-queue';
import type { CredentialProbeResult } from '@/components/console/types';

/**
 * The batch tester is a scheduler: these tests drive it with a stub probe that counts how
 * many calls are in flight at once, so "one at a time" and "at most N" are measured, not
 * assumed (acceptance AC-5).
 */

function result(overrides: Partial<CredentialProbeResult> = {}): CredentialProbeResult {
  return {
    ok: true,
    inconclusive: false,
    health: 'ok',
    status: 200,
    latencyMs: 10,
    message: 'ok',
    checkedAt: '2025-01-01T00:00:00.000Z',
    decidedBy: 'models',
    legs: [],
    ...overrides,
  };
}

function ids(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `key-${index + 1}`);
}

/** A probe that takes one macrotask, tracking the highest number of calls in flight. */
function trackedProbe(outcome: (id: string) => CredentialProbeResult | Error = () => result()) {
  const state = { inFlight: 0, peak: 0, order: [] as string[] };
  const run = async (id: string): Promise<CredentialProbeResult> => {
    state.inFlight += 1;
    state.peak = Math.max(state.peak, state.inFlight);
    state.order.push(id);
    await new Promise((resolve) => setTimeout(resolve, 1));
    state.inFlight -= 1;
    const answer = outcome(id);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { state, run };
}

describe('resolveConcurrency', () => {
  it('is always 1 when sequential, whatever was requested', () => {
    expect(resolveConcurrency('sequential', 10)).toBe(1);
    expect(resolveConcurrency('sequential')).toBe(1);
  });

  it('defaults to 5 and never exceeds the hard cap of 10', () => {
    expect(resolveConcurrency('parallel')).toBe(TEST_CONCURRENCY_DEFAULT);
    expect(TEST_CONCURRENCY_DEFAULT).toBe(5);
    expect(resolveConcurrency('parallel', 3)).toBe(3);
    expect(resolveConcurrency('parallel', 10)).toBe(10);
    expect(resolveConcurrency('parallel', 500)).toBe(TEST_CONCURRENCY_MAX);
    expect(TEST_CONCURRENCY_MAX).toBe(10);
  });

  it('falls back to the default for nonsense', () => {
    expect(resolveConcurrency('parallel', 0)).toBe(5);
    expect(resolveConcurrency('parallel', Number.NaN)).toBe(5);
    expect(resolveConcurrency('parallel', -4)).toBe(5);
  });
});

describe('sequential mode', () => {
  it('keeps exactly one probe in flight and runs in the given order', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'sequential', concurrency: 10 });
    const summary = await queue.start(ids(12));
    expect(probe.state.peak).toBe(1);
    expect(probe.state.order).toEqual(ids(12));
    expect(summary).toMatchObject({ total: 12, done: 12, ok: 12, failed: 0, cancelled: false });
  });
});

describe('parallel mode', () => {
  it.each([3, 5, 10])('keeps exactly %i probes in flight when there are enough keys', async (n) => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'parallel', concurrency: n });
    await queue.start(ids(40));
    expect(probe.state.peak).toBe(n);
  });

  it('caps a request for 50 at 10', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'parallel', concurrency: 50 });
    await queue.start(ids(60));
    expect(probe.state.peak).toBe(10);
  });

  it('never spins up more workers than there are keys', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'parallel', concurrency: 10 });
    await queue.start(ids(2));
    expect(probe.state.peak).toBe(2);
  });
});

describe('outcomes and progress', () => {
  it('counts ok, failed and inconclusive separately and keeps going after a failure', async () => {
    const probe = trackedProbe((id) => {
      if (id === 'key-2') return result({ ok: false, health: 'invalid', status: 401 });
      if (id === 'key-3') return result({ ok: false, inconclusive: true, health: 'unknown' });
      if (id === 'key-4') return new ApiError('boom', 500, 'http');
      return result();
    });
    const events: QueueItemEvent[] = [];
    const progress: QueueProgress[] = [];
    const queue = createTestQueue({
      run: probe.run,
      mode: 'sequential',
      onItem: (event) => events.push(event),
      onProgress: (value) => progress.push(value),
    });
    const summary = await queue.start(ids(5));
    expect(summary).toMatchObject({ total: 5, done: 5, ok: 2, failed: 2, inconclusive: 1 });
    expect(summary.failedIds).toEqual(['key-2', 'key-4']);
    const states = new Map(events.filter((e) => e.state !== 'queued' && e.state !== 'testing').map((e) => [e.id, e.state]));
    expect(states.get('key-3')).toBe('inconclusive');
    expect(events.find((e) => e.id === 'key-4' && e.state === 'failed')?.error).toBe('boom');
    expect(progress.at(-1)).toEqual({
      total: 5,
      done: 5,
      ok: 2,
      failed: 2,
      inconclusive: 1,
      noCredit: 0,
    });
  });

  it('counts an out-of-credit key once, and only out-of-credit ones (No credit N)', async () => {
    const probe = trackedProbe((id) => {
      if (id === 'key-1') return result({ ok: false, health: 'exhausted', status: 402 });
      if (id === 'key-2') return result({ ok: false, health: 'invalid', status: 401 });
      if (id === 'key-3') return new ApiError('boom', 500, 'http');
      return result();
    });
    const progress: QueueProgress[] = [];
    const queue = createTestQueue({
      run: probe.run,
      mode: 'sequential',
      onProgress: (value) => progress.push(value),
    });
    const summary = await queue.start(ids(4));
    // `noCredit` is a subset of `failed`, not a fourth bucket: one exhausted, one invalid
    // and one that never reached the upstream.
    expect(summary).toMatchObject({ ok: 1, failed: 3, inconclusive: 0, noCredit: 1 });
    expect(progress.at(-1)).toMatchObject({ done: 4, failed: 3, noCredit: 1 });
  });

  it('announces every key as queued before the first probe starts', async () => {
    const probe = trackedProbe();
    const events: QueueItemEvent[] = [];
    const queue = createTestQueue({ run: probe.run, mode: 'sequential', onItem: (e) => events.push(e) });
    await queue.start(ids(3));
    expect(events.slice(0, 3).map((e) => e.state)).toEqual(['queued', 'queued', 'queued']);
    expect(events[3]).toMatchObject({ id: 'key-1', state: 'testing' });
  });

  it('removes duplicate ids and accepts an empty list', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'parallel' });
    expect((await queue.start(['a', 'a', 'b'])).total).toBe(2);
    expect(await queue.start([])).toMatchObject({ total: 0, done: 0 });
  });
});

describe('cancel', () => {
  it('aborts what is in flight, skips the rest and reports a cancelled run', async () => {
    const started: string[] = [];
    const run = (id: string, signal: AbortSignal): Promise<CredentialProbeResult> => {
      started.push(id);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    };
    const events: QueueItemEvent[] = [];
    const queue = createTestQueue({ run, mode: 'parallel', concurrency: 3, onItem: (e) => events.push(e) });
    const pending = queue.start(ids(10));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(queue.running).toBe(true);
    queue.cancel();
    const summary = await pending;
    expect(started).toHaveLength(3);
    expect(summary.cancelled).toBe(true);
    expect(summary.skippedIds).toHaveLength(10);
    expect(summary.done).toBe(0);
    expect(queue.running).toBe(false);
    expect(events.filter((e) => e.state === 'skipped')).toHaveLength(10);
  });

  it('does nothing when no run is active, and a queue can run again afterwards', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'sequential' });
    queue.cancel();
    expect((await queue.start(ids(2))).done).toBe(2);
    expect((await queue.start(ids(3))).done).toBe(3);
  });

  it('refuses a second run while one is active', async () => {
    const probe = trackedProbe();
    const queue = createTestQueue({ run: probe.run, mode: 'sequential' });
    const first = queue.start(ids(2));
    await expect(queue.start(ids(2))).rejects.toThrow(/already in progress/);
    await first;
  });
});

describe('session expiry', () => {
  it('stops the whole queue on a 401 and flags the summary', async () => {
    const probe = trackedProbe((id) =>
      id === 'key-3' ? new ApiError('Your session has expired. Sign in again.', 401, 'http') : result(),
    );
    const queue = createTestQueue({ run: probe.run, mode: 'sequential' });
    const summary = await queue.start(ids(8));
    expect(summary.stoppedBySession).toBe(true);
    expect(summary.cancelled).toBe(false);
    expect(summary.done).toBe(2);
    expect(probe.state.order).toEqual(['key-1', 'key-2', 'key-3']);
    expect(summary.skippedIds).toEqual(['key-3', 'key-4', 'key-5', 'key-6', 'key-7', 'key-8']);
    expect(summary.failedIds).toEqual([]);
  });

  it('aborts the probes still in flight in parallel mode', async () => {
    let aborted = 0;
    const run = (id: string, signal: AbortSignal): Promise<CredentialProbeResult> =>
      new Promise((_resolve, reject) => {
        if (id === 'key-1') {
          setTimeout(() => reject(new ApiError('expired', 401, 'http')), 2);
          return;
        }
        signal.addEventListener('abort', () => {
          aborted += 1;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const queue = createTestQueue({ run, mode: 'parallel', concurrency: 3 });
    const summary = await queue.start(ids(9));
    expect(summary.stoppedBySession).toBe(true);
    expect(aborted).toBe(2);
    expect(summary.done).toBe(0);
  });

  it('honours a custom fatal predicate', async () => {
    const mode: QueueMode = 'sequential';
    const probe = trackedProbe((id) => (id === 'key-2' ? new Error('stop') : result()));
    const queue = createTestQueue({ run: probe.run, mode, isFatal: (e) => e instanceof Error && e.message === 'stop' });
    const summary = await queue.start(ids(4));
    expect(summary.stoppedBySession).toBe(true);
    expect(summary.done).toBe(1);
  });
});
