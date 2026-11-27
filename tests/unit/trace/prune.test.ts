import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute as runSql, queryAll, queryOne } from '@/lib/db';
import { prepareTestEnv } from '../test-helpers';
import { createTraceRecorder } from '@/lib/trace/recorder';
import {
  closeStaleTraces,
  eraseTracesForUser,
  pruneTraces,
} from '@/lib/trace/store';
import { runMaintenanceBeat, stopAgentMaintenanceForTests } from '@/lib/agent/maintenance';

/**
 * AC-21 / spec §6.4: the retention promise, and the crash-orphan repair.
 *
 * Both halves matter and they fail differently. An expired row that is never deleted grows the
 * database forever; an `open` row that is never corrected renders as "still capturing" on a
 * request that ended days ago. Neither is visible without a test that actually ages a row.
 */

const INPUT = {
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'prune',
  stream: false,
  userId: 'u_1',
  apiKeyId: null,
  conversationKey: null,
  client: null,
};

/** One flushed trace, with one span and one body. */
function seed(traceId: string): void {
  const recorder = createTraceRecorder(traceId, INPUT, 'full');
  const span = recorder.begin('ingress', 'start');
  recorder.attach(span, 'request', '{"a":1}');
  span.end('ok');
  recorder.finish({ status: 200 });
  recorder.flush(null);
}

/** Age one trace past (or short of) its retention. */
function age(traceId: string, days: number): void {
  runSql('UPDATE request_traces SET expires_at = ? WHERE trace_id = ?', [
    Date.now() - days * 86_400_000,
    traceId,
  ]);
}

beforeEach(() => {
  prepareTestEnv();
  stopAgentMaintenanceForTests();
});

describe('trace retention', () => {
  it('deletes expired traces with their spans and bodies, and keeps the live ones', () => {
    const old = 'a'.repeat(32);
    const live = 'b'.repeat(32);
    seed(old);
    seed(live);
    age(old, 1);

    expect(pruneTraces()).toBe(1);
    expect(queryOne('SELECT 1 AS x FROM request_traces WHERE trace_id = ?', [old])).toBeUndefined();
    expect(queryAll('SELECT 1 AS x FROM request_trace_spans WHERE trace_id = ?', [old])).toEqual([]);
    expect(queryAll('SELECT 1 AS x FROM request_trace_bodies WHERE trace_id = ?', [old])).toEqual([]);
    // The one still inside its window is untouched, children included.
    expect(queryOne('SELECT 1 AS x FROM request_traces WHERE trace_id = ?', [live])).toBeDefined();
    expect(queryAll('SELECT 1 AS x FROM request_trace_spans WHERE trace_id = ?', [live])).toHaveLength(1);
  });

  it('is idempotent: a second sweep finds nothing and returns zero', () => {
    const old = 'c'.repeat(32);
    seed(old);
    age(old, 2);
    expect(pruneTraces()).toBe(1);
    expect(pruneTraces()).toBe(0);
  });

  it('batches its deletes instead of taking the write lock for one huge statement', () => {
    // 600 expired traces: more than one batch of 500, so the loop must run twice.
    for (let index = 0; index < 600; index += 1) {
      const id = index.toString(16).padStart(32, '0');
      seed(id);
      age(id, 1);
    }
    expect(pruneTraces()).toBe(600);
    expect(queryAll('SELECT 1 AS x FROM request_traces')).toEqual([]);
  }, 60_000);

  it('corrects a crash-orphaned "open" row after an hour, and leaves a fresh one alone', () => {
    const stale = 'd'.repeat(32);
    const fresh = 'e'.repeat(32);
    seed(stale);
    seed(fresh);
    runSql("UPDATE request_traces SET capture_state = 'open', created_at = ? WHERE trace_id = ?", [
      Date.now() - 7_200_000,
      stale,
    ]);
    runSql("UPDATE request_traces SET capture_state = 'open' WHERE trace_id = ?", [fresh]);

    expect(closeStaleTraces()).toBe(1);
    expect(
      queryOne<{ capture_state: string }>('SELECT capture_state FROM request_traces WHERE trace_id = ?', [stale])
        ?.capture_state,
    ).toBe('partial');
    // Still capturing, because an hour has not passed for it.
    expect(
      queryOne<{ capture_state: string }>('SELECT capture_state FROM request_traces WHERE trace_id = ?', [fresh])
        ?.capture_state,
    ).toBe('open');
  });

  it('erases one account traces on purge, without touching another account', () => {
    const mine = 'f'.repeat(32);
    const theirs = '1'.repeat(32);
    for (const [traceId, userId] of [
      [mine, 'user-a'],
      [theirs, 'user-b'],
    ] as const) {
      const recorder = createTraceRecorder(traceId, { ...INPUT, userId }, 'full');
      recorder.begin('ingress', 'start').end('ok');
      recorder.flush(null);
    }
    expect(eraseTracesForUser('user-a')).toBe(1);
    expect(queryOne('SELECT 1 AS x FROM request_traces WHERE trace_id = ?', [mine])).toBeUndefined();
    expect(queryOne('SELECT 1 AS x FROM request_traces WHERE trace_id = ?', [theirs])).toBeDefined();
  });
});

describe('maintenance beat reports the trace work', () => {
  it('carries tracesPruned and tracesClosedStale in its result', () => {
    const old = '2'.repeat(32);
    seed(old);
    age(old, 3);
    const beat = runMaintenanceBeat();
    expect(beat.tracesPruned).toBeGreaterThanOrEqual(1);
    expect(typeof beat.tracesClosedStale).toBe('number');
  });

  it('does not let a trace failure take the rest of the beat down', () => {
    // The prune is wrapped in `safely()`: a broken table must cost one number, not the beat.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    runSql('ALTER TABLE request_traces RENAME TO request_traces_hidden');
    const beat = runMaintenanceBeat();
    expect(beat.tracesPruned).toBe(0);
    // The earlier steps still ran, which is the property `safely()` exists for.
    expect(typeof beat.runsPruned).toBe('number');
    runSql('ALTER TABLE request_traces_hidden RENAME TO request_traces');
    warn.mockRestore();
  });
});
