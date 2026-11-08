import { describe, expect, it, vi } from 'vitest';
import {
  createTestQueue,
  decisiveFailures,
  type QueueItemEvent,
  type QueueSummary,
} from '@/components/console/credential-test-queue';
import { failedDeleteTarget } from '@/components/console/providers/use-pool-controller';
import type { CredentialIdScope, CredentialProbeResult } from '@/components/console/types';

/**
 * "Delete every key whose test failed" (AC-8 / AC-9), console side.
 *
 * The dangerous half is the *set* of keys: a failure of our own request (network error, a
 * probe already running, an expired session) is not a verdict about the key, and deleting
 * it would throw away a key nobody tested. So the scope is reduced from the events of the
 * run itself and never from a map of "latest results" that outlives it.
 */

function probe(overrides: Partial<CredentialProbeResult> = {}): CredentialProbeResult {
  return {
    ok: false,
    inconclusive: false,
    health: 'invalid',
    status: 401,
    latencyMs: 90,
    message: 'upstream rejected the key (401)',
    checkedAt: '2025-06-01T00:00:00.000Z',
    decidedBy: 'models',
    legs: [],
    ...overrides,
  };
}

describe('decisiveFailures', () => {
  it('keeps a failure that carries a verdict', () => {
    const events: QueueItemEvent[] = [
      { id: 'a', state: 'failed', result: probe() },
      { id: 'b', state: 'ok', result: probe({ ok: true, health: 'ok' }) },
      { id: 'c', state: 'inconclusive', result: probe({ inconclusive: true, health: 'unknown' }) },
    ];
    expect(decisiveFailures(events)).toEqual(['a']);
  });

  it('drops a failure with no verdict: that was our request, not the key', () => {
    expect(decisiveFailures([{ id: 'b', state: 'failed', error: 'network down' }])).toEqual([]);
  });

  it('drops a failure the probe itself called inconclusive', () => {
    const events: QueueItemEvent[] = [
      { id: 'c', state: 'failed', result: probe({ inconclusive: true, health: 'unknown' }) },
    ];
    expect(decisiveFailures(events)).toEqual([]);
  });

  it('reports each key once, in the order the run finished them', () => {
    const events: QueueItemEvent[] = [
      { id: 'b', state: 'failed', result: probe() },
      { id: 'a', state: 'failed', result: probe({ health: 'exhausted' }) },
    ];
    expect(decisiveFailures(events)).toEqual(['b', 'a']);
  });
});

describe('a run reduces its own failures (AC-9, the R-01 regression)', () => {
  it('separates "the key failed" from "we could not test the key"', async () => {
    const queue = createTestQueue({
      mode: 'parallel',
      concurrency: 2,
      run: async (id) => {
        if (id === 'flaky-request') throw new Error('the request was aborted');
        return probe();
      },
    });
    const summary: QueueSummary = await queue.start(['dead', 'flaky-request']);
    expect(summary.failedIds.sort()).toEqual(['dead', 'flaky-request']);
    expect(summary.decisiveFailedIds).toEqual(['dead']);
  });

  it('is not polluted by an earlier run in the same session', async () => {
    // First run: both keys are judged failed. A "latest results" map would remember them.
    const first = createTestQueue({
      mode: 'sequential',
      run: async () => probe(),
    });
    const before = await first.start(['a', 'b']);
    expect(before.decisiveFailedIds.sort()).toEqual(['a', 'b']);

    // Second run: `b` cannot be probed at all this time (the request itself fails).
    const second = createTestQueue({
      mode: 'sequential',
      run: async (id) => {
        if (id === 'b') throw new Error('probe request failed');
        return probe();
      },
    });
    const after = await second.start(['a', 'b']);
    expect(after.failedIds.sort()).toEqual(['a', 'b']);
    // The previous run's verdict about `b` must not leak into this one's delete scope.
    expect(after.decisiveFailedIds).toEqual(['a']);
  });

  it('counts an inconclusive answer as neither ok nor a failure to delete', async () => {
    const queue = createTestQueue({
      mode: 'sequential',
      run: async () => probe({ inconclusive: true, health: 'unknown', ok: false }),
    });
    const summary = await queue.start(['unknown-key']);
    expect(summary.failedIds).toEqual([]);
    expect(summary.decisiveFailedIds).toEqual([]);
    expect(summary.inconclusive).toBe(1);
  });
});

describe('the scope a cleanup sends', () => {
  const filter = { status: 'failed' as const, search: '' };

  function scope(overrides: Partial<CredentialIdScope> = {}): CredentialIdScope {
    return { ids: ['a', 'b'], total: 2, truncated: false, ...overrides };
  }

  it('sends the filter with the count it confirmed, so unloaded rows are covered', () => {
    expect(failedDeleteTarget(scope(), filter)).toEqual({
      ids: ['a', 'b'],
      scope: { filter, expectedTotal: 2 },
    });
  });

  it('falls back to the ids when the walk was truncated', () => {
    const target = failedDeleteTarget(scope({ truncated: true, total: 5000 }), filter);
    expect(target?.scope).toBeNull();
    expect(target?.ids).toEqual(['a', 'b']);
  });

  it('sends nothing when nothing failed', () => {
    expect(failedDeleteTarget(scope({ ids: [], total: 0 }), filter)).toBeNull();
  });
});
