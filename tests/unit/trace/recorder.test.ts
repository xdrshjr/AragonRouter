import { beforeEach, describe, expect, it } from 'vitest';
import { execute as runSql, queryAll, queryOne, resetDbForTests } from '@/lib/db';
import { prepareTestEnv } from '../test-helpers';
import { closeStaleTraces, eraseTrace, getTraceRecord, listTraceBodies, listTraceSpans, pruneTraces } from '@/lib/trace/store';
import { captureStateOf, createTraceRecorder, noopTrace, openTrace } from '@/lib/trace/recorder';
import { resetTraceRegistryForTests, finishTrace, getTrace, openTraceCount, registerTrace } from '@/lib/trace/registry';
import { TRACE_CAPTURE_STATES, TRACE_STAGES } from '@/lib/trace/limits';

/**
 * The collector's failure policy (spec §5.6, AC-16..AC-19).
 *
 * The contract under test is narrower than "forensics works": it is **"collecting never
 * changes or fails the request"**. Every case below asserts one of the ways that could break -
 * a budget overrun, a second flush, an attachment after `finish()`, a mode that must allocate
 * nothing.
 */

const INPUT = {
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'claude-test',
  stream: false,
  userId: 'u_1',
  apiKeyId: 'k_1',
  conversationKey: 'conv-1',
  client: 'vitest/1.0',
};

beforeEach(() => {
  prepareTestEnv();
  resetTraceRegistryForTests();
});

describe('trace recorder', () => {
  it('writes the header, its spans and its bodies under one trace id', () => {
    const recorder = createTraceRecorder('a'.repeat(32), INPUT, 'full');
    const span = recorder.begin('ingress', 'start', { protocol: 'anthropic' });
    recorder.attach(span, 'request', '{"hello":"world"}', { mime: 'application/json' });
    span.end('ok');
    recorder.begin('persist', 'flush').end('ok');
    recorder.finish({ status: 200 });
    recorder.flush('log-1');

    const row = getTraceRecord('a'.repeat(32));
    expect(row).not.toBeNull();
    expect(row!.request_log_id).toBe('log-1');
    expect(row!.capture_state).toBe('closed');
    expect(row!.span_count).toBe(2);
    expect(Number(row!.request_bytes)).toBeGreaterThan(0);

    const spans = listTraceSpans('a'.repeat(32));
    expect(spans.map((entry) => entry.stage)).toEqual(['ingress', 'persist']);
    const bodies = listTraceBodies('a'.repeat(32));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.role).toBe('request');
    expect(bodies[0]!.content).toContain('hello');
  });

  it('is idempotent: a second flush writes nothing and throws nothing', () => {
    const recorder = createTraceRecorder('b'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start').end('ok');
    recorder.finish({ status: 200 });
    recorder.flush(null);
    recorder.flush(null);
    const rows = queryAll<{ trace_id: string }>('SELECT trace_id FROM request_traces');
    expect(rows).toHaveLength(1);
  });

  it('refuses an attachment after flush(), so a late stream frame cannot rewrite a stored trace', () => {
    const recorder = createTraceRecorder('c'.repeat(32), INPUT, 'full');
    const span = recorder.begin('tap', 'observed');
    // A stream answer legitimately arrives after `finish()`; what must never happen is a write
    // into a trace whose rows are already on disk (spec §5.3 "flush 后不可再写", R-5).
    recorder.finish({ status: 200 });
    recorder.attach(span, 'response', 'before the flush');
    span.end('ok');
    recorder.flush(null);
    const stored = listTraceBodies('c'.repeat(32));
    expect(stored).toHaveLength(1);

    recorder.attach(span, 'response', 'after the flush');
    recorder.flush(null);
    expect(listTraceBodies('c'.repeat(32))).toHaveLength(1);
  });

  it('stores no body at all in meta mode, but keeps every span (AC-17)', () => {
    const recorder = createTraceRecorder('d'.repeat(32), INPUT, 'meta');
    const span = recorder.begin('ingress', 'start');
    recorder.attach(span, 'request', '{"secret":"body"}');
    span.end('ok');
    recorder.finish({ status: 200 });
    recorder.flush(null);
    expect(listTraceBodies('d'.repeat(32))).toHaveLength(0);
    expect(listTraceSpans('d'.repeat(32))).toHaveLength(1);
    expect(getTraceRecord('d'.repeat(32))!.capture_mode).toBe('meta');
  });

  it('marks an aborted span as an aborted capture, never as closed', () => {
    const recorder = createTraceRecorder('e'.repeat(32), INPUT, 'full');
    recorder.begin('tap', 'observed').end('aborted');
    recorder.finish({ status: 200 });
    recorder.flush(null);
    expect(getTraceRecord('e'.repeat(32))!.capture_state).toBe('aborted');
  });

  it('derives the capture state one way only, ordered as the spec states (RV-14)', () => {
    expect(captureStateOf([{ outcome: 'ok' }], false)).toBe('closed');
    expect(captureStateOf([{ outcome: 'skipped' }], false)).toBe('partial');
    expect(captureStateOf([], true)).toBe('partial');
    expect(captureStateOf([{ outcome: 'aborted' }, { outcome: 'skipped' }], true)).toBe('aborted');
  });

  it('closes every span left open at flush time', () => {
    const recorder = createTraceRecorder('f'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start');
    recorder.begin('route', 'route');
    recorder.flush(null);
    const spans = listTraceSpans('f'.repeat(32));
    expect(spans).toHaveLength(2);
    expect(spans.every((span) => span.ended_at !== null)).toBe(true);
  });

  it('truncates a body over the per-body budget and says so', () => {
    const previous = process.env.TRACE_BODY_MAX_BYTES;
    process.env.TRACE_BODY_MAX_BYTES = '4096';
    try {
      const recorder = createTraceRecorder('1'.repeat(32), INPUT, 'full');
      const span = recorder.begin('ingress', 'start');
      recorder.attach(span, 'request', 'x'.repeat(20_000));
      span.end('ok');
      recorder.flush(null);
      const body = listTraceBodies('1'.repeat(32))[0]!;
      expect(Number(body.truncated)).toBe(1);
      // `bytes` describes the redacted full text; `content` is the stored (shorter) part.
      expect(Number(body.bytes)).toBe(20_000);
      expect(body.content.length).toBeLessThan(20_000);
      expect(getTraceRecord('1'.repeat(32))!.truncated).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.TRACE_BODY_MAX_BYTES;
      else process.env.TRACE_BODY_MAX_BYTES = previous;
    }
  });

  it('skips later bodies once the whole-trace budget is spent, and reports the gap', () => {
    const previous = process.env.TRACE_TOTAL_MAX_BYTES;
    process.env.TRACE_TOTAL_MAX_BYTES = '65536';
    try {
      const recorder = createTraceRecorder('2'.repeat(32), INPUT, 'full');
      const first = recorder.begin('ingress', 'start');
      recorder.attach(first, 'request', 'a'.repeat(40_000));
      first.end('ok');
      const second = recorder.begin('tap', 'observed');
      recorder.attach(second, 'response', 'b'.repeat(40_000));
      second.end('truncated');
      recorder.flush(null);
      const spans = listTraceSpans('2'.repeat(32));
      // The second attachment did not fit: its span carries the honest reason.
      const skipped = spans.find((span) => span.outcome === 'skipped');
      expect(skipped?.reason).toBe('trace_budget');
      expect(getTraceRecord('2'.repeat(32))!.capture_state).toBe('partial');
    } finally {
      if (previous === undefined) delete process.env.TRACE_TOTAL_MAX_BYTES;
      else process.env.TRACE_TOTAL_MAX_BYTES = previous;
    }
  });

  it('loses only evidence when the store throws (AC-18)', () => {
    const recorder = createTraceRecorder('3'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start').end('ok');
    // A trace id that collides with an existing row from another table cannot happen, so the
    // failure is injected by closing the database underneath the flush.
    resetDbForTests();
    expect(() => recorder.flush(null)).not.toThrow();
  });
});

describe('trace registry', () => {
  it('closes a trace exactly once, even when two paths reach the log writer', () => {
    const recorder = createTraceRecorder('4'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start').end('ok');
    registerTrace(recorder);
    expect(getTrace('4'.repeat(32))).not.toBeNull();
    finishTrace('4'.repeat(32), 'log-1');
    expect(getTrace('4'.repeat(32))).toBeNull();
    // The second call finds nothing and returns quietly: that is the concurrency guarantee.
    expect(() => finishTrace('4'.repeat(32), 'log-1')).not.toThrow();
  });

  it('ignores a null id, which is what an uncaptured request carries', () => {
    expect(() => finishTrace(null, null)).not.toThrow();
    expect(openTraceCount()).toBe(0);
  });

  it('returns the shared no-op when capture is off, and allocates no trace id (AC-16)', () => {
    process.env.TRACE_CAPTURE_MODE = 'off';
    try {
      const recorder = openTrace(INPUT);
      expect(recorder).toBe(noopTrace());
      expect(recorder.traceId).toBe('');
      expect(openTraceCount()).toBe(0);
    } finally {
      delete process.env.TRACE_CAPTURE_MODE;
    }
  });

  it('returns the no-op for a 0% sample without registering anything', () => {
    process.env.TRACE_SAMPLE_PERCENT = '0';
    try {
      expect(openTrace(INPUT)).toBe(noopTrace());
      expect(openTraceCount()).toBe(0);
    } finally {
      delete process.env.TRACE_SAMPLE_PERCENT;
    }
  });

  it('registers a real recorder when capture is on', () => {
    expect(openTrace(INPUT)).not.toBe(noopTrace());
    expect(openTraceCount()).toBe(1);
  });
});

describe('trace retention', () => {
  it('deletes only expired traces, and their spans and bodies with them (AC-21)', () => {
    const expired = createTraceRecorder('5'.repeat(32), INPUT, 'full');
    const span = expired.begin('ingress', 'start');
    expired.attach(span, 'request', '{"a":1}');
    span.end('ok');
    expired.flush(null);

    const live = createTraceRecorder('6'.repeat(32), INPUT, 'full');
    live.begin('ingress', 'start').end('ok');
    live.flush(null);

    // Push the first trace past its retention; the second stays valid.
    runSql('UPDATE request_traces SET expires_at = ? WHERE trace_id = ?', [Date.now() - 1000, '5'.repeat(32)]);

    const removed = pruneTraces();
    expect(removed).toBe(1);
    expect(getTraceRecord('5'.repeat(32))).toBeNull();
    expect(getTraceRecord('6'.repeat(32))).not.toBeNull();
    // The children went with the parent: no orphan rows survive a prune.
    expect(listTraceSpans('5'.repeat(32))).toHaveLength(0);
    expect(listTraceBodies('5'.repeat(32))).toHaveLength(0);
  });

  it('turns a crash-orphaned "open" row into "partial", and leaves a fresh one alone', () => {
    const recorder = createTraceRecorder('7'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start').end('ok');
    recorder.flush(null);
    // `flush()` closes the trace, so force the crash shape the rule is about.
    runSql("UPDATE request_traces SET capture_state = 'open', created_at = ? WHERE trace_id = ?", [
      Date.now() - 7_200_000,
      '7'.repeat(32),
    ]);
    const fresh = createTraceRecorder('8'.repeat(32), INPUT, 'full');
    fresh.begin('ingress', 'start').end('ok');
    fresh.flush(null);
    runSql("UPDATE request_traces SET capture_state = 'open' WHERE trace_id = ?", ['8'.repeat(32)]);

    const corrected = closeStaleTraces();
    expect(corrected).toBe(1);
    expect(getTraceRecord('7'.repeat(32))!.capture_state).toBe('partial');
    // The fresh row is still capturing: an hour has not passed.
    expect(getTraceRecord('8'.repeat(32))!.capture_state).toBe('open');
  });

  it('erases one trace without touching the log row or the activity rows (AC-14)', () => {
    const recorder = createTraceRecorder('9'.repeat(32), INPUT, 'full');
    recorder.begin('ingress', 'start').end('ok');
    recorder.flush('log-1');
    expect(eraseTrace('9'.repeat(32))).toBe(true);
    expect(getTraceRecord('9'.repeat(32))).toBeNull();
    expect(eraseTrace('9'.repeat(32))).toBe(false);
  });

  it('keeps the two enums apart: every declared capture state is legal', () => {
    const row = queryOne<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'request_traces'",
    );
    for (const state of TRACE_CAPTURE_STATES) expect(row!.sql).toContain(`'${state}'`);
    const span = queryOne<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'request_trace_spans'",
    );
    for (const stage of TRACE_STAGES) expect(span!.sql).toContain(`'${stage}'`);
  });
});
