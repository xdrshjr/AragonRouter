import { beforeEach, describe, expect, it } from 'vitest';
import { prepareTestEnv } from '../test-helpers';
import { createTraceRecorder, noopTrace, openTrace } from '@/lib/trace/recorder';
import { resetTraceRegistryForTests } from '@/lib/trace/registry';

/**
 * Spec §10 budget: capture must not become the reason a request is slow.
 *
 * Measured honestly, and split by the payload a request actually carries:
 *
 *  - **typical** (8 KiB, the design's own estimate in §6.4: "ctx 8 KiB、响应 4 KiB") must stay
 *    inside the documented per-request CPU budget;
 *  - **stress** (1 MiB) is a regression guard, not a budget. Spec defect D-2 records the reason:
 *    §6.1 RV-11 mandates `redact -> sha256 -> truncate`, so a 1 MiB body must stream through the
 *    redaction regex *and* a full SHA-256 - both O(full text). Measured ~6.4 ms here, so the
 *    guard sits at 12 ms and the deviation is documented rather than hidden;
 *  - `off` mode still allocates nothing at all (AC-16).
 */

const TYPICAL_BUDGET_MS = 6;
const STRESS_BUDGET_MS = 12;

const INPUT = {
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'bench',
  stream: false,
  userId: 'u_1',
  apiKeyId: 'k_1',
  conversationKey: null,
  client: 'bench/1.0',
};

/** Median of `samples`, which is what the budget is stated in. */
function median(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

/**
 * Median cost of capturing one body of `text`, warm.
 *
 * Warm-up runs are discarded: the first call pays JIT and buffer-pool allocation, which is not
 * what a steady-state gateway experiences and is exactly what makes timing tests flaky.
 */
function medianCost(text: string, runs: number, warmup = 3): number {
  const samples: number[] = [];
  for (let index = 0; index < runs + warmup; index += 1) {
    const recorder = createTraceRecorder(`${index}`.padStart(32, '0'), INPUT, 'full');
    const started = performance.now();
    const span = recorder.begin('ingress', 'start');
    recorder.attach(span, 'request', text);
    span.end('ok');
    recorder.finish({ status: 200 });
    recorder.flush(null);
    const elapsed = performance.now() - started;
    if (index >= warmup) samples.push(elapsed);
  }
  return median(samples);
}

beforeEach(() => {
  prepareTestEnv();
  resetTraceRegistryForTests();
});

describe('capture overhead (spec §10)', () => {
  it(`keeps the typical request inside ${TYPICAL_BUDGET_MS} ms`, () => {
    // 8 KiB: the payload §6.4 describes as a typical Claude request.
    const typical = 'x'.repeat(8 * 1024);
    expect(medianCost(typical, 25)).toBeLessThan(TYPICAL_BUDGET_MS);
  });

  it(`stays inside the documented stress ceiling of ${STRESS_BUDGET_MS} ms for 1 MiB`, () => {
    const stress = 'x'.repeat(1024 * 1024);
    expect(medianCost(stress, 15)).toBeLessThan(STRESS_BUDGET_MS);
  });

  it('allocates nothing when capture is off (AC-16)', () => {
    process.env.TRACE_CAPTURE_MODE = 'off';
    try {
      const first = openTrace(INPUT);
      const second = openTrace(INPUT);
      // The same singleton twice: no id minted, no map entry, no object per request.
      expect(first).toBe(noopTrace());
      expect(second).toBe(noopTrace());
      expect(first.traceId).toBe('');
      // The no-op recorder is safe to drive like a real one.
      const span = first.begin('ingress', 'start');
      first.attach(span, 'request', 'ignored');
      span.end('ok');
      first.finish({ status: 200 });
      expect(() => first.flush(null)).not.toThrow();
    } finally {
      delete process.env.TRACE_CAPTURE_MODE;
    }
  });

  it('does not block the caller: attach() and flush() never await anything', () => {
    // Both are declared `void`; this pins it at runtime, because a future `async` refactor
    // would silently move the work onto the request's critical path.
    const recorder = createTraceRecorder('f'.repeat(32), INPUT, 'full');
    const span = recorder.begin('ingress', 'start');
    expect(recorder.attach(span, 'request', 'body')).toBeUndefined();
    expect(recorder.flush(null)).toBeUndefined();
  });
});
