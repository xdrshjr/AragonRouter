import { describe, expect, it } from 'vitest';
import { orderCredentials, type CredentialStub } from '@/lib/provider-credentials';
import { referenceOrderCredentials } from './selection-reference';

const NOW = 1_700_000_000_000;
/**
 * Measured: linear-ish code (n log n sorts) lands at 4.2-5.6, the frozen quadratic code at
 * 14.6. 9 sits between them with room for noise on both sides.
 */
const RATIO_LIMIT = 9;

/**
 * Complexity gate, not a stopwatch: the ratio t(4000)/t(1000) is a property of the
 * algorithm (about 4 when linear, about 16 when quadratic) and barely moves with machine
 * speed. `PERF_SUBJECT=reference` points the gate at the frozen quadratic implementation,
 * which is how the "gate must go red on the old code" mutation check is reproduced.
 */
const subject = process.env.PERF_SUBJECT === 'reference' ? referenceOrderCredentials : orderCredentials;

/** 40% cooling, 20% observation, 10% RPM backoff, 30% normal (T-4). */
function buildPool(size: number): { stubs: CredentialStub[]; loaded: Set<string> } {
  const loaded = new Set<string>();
  const stubs = Array.from({ length: size }, (_, index): CredentialStub => {
    const slot = index % 10;
    const base: CredentialStub = {
      id: `c${index}`,
      position: index,
      cooldownUntil: null,
      health: 'ok',
      consecutiveFailures: 0,
      rpmLimit: null,
    };
    if (slot < 4) return { ...base, cooldownUntil: NOW + 1000 + (index % 97) * 10 };
    if (slot < 6) return { ...base, health: 'invalid', consecutiveFailures: index % 5 };
    if (slot === 6) {
      loaded.add(base.id);
      return { ...base, rpmLimit: 10 };
    }
    return base;
  });
  return { stubs, loaded };
}

function bestMs(size: number, runs: number): number {
  const { stubs, loaded } = buildPool(size);
  const load = (entry: CredentialStub): number => (loaded.has(entry.id) ? 1.5 : 0);
  // Fewer repetitions as n grows keeps every timed sample near the same wall time.
  const repeats = Math.max(1, Math.round(200_000 / size));
  const input = { stubs, strategy: 'failover' as const, cursor: 0, now: NOW, load };
  const samples: number[] = [];
  for (let run = 0; run < runs + 3; run += 1) {
    const started = performance.now();
    for (let repeat = 0; repeat < repeats; repeat += 1) subject(input);
    if (run >= 3) samples.push((performance.now() - started) / repeats);
  }
  // Best-of rather than the median: scheduling and GC pauses only ever add time, so the
  // minimum is the least noisy estimate of the algorithm's own cost.
  return Math.min(...samples);
}

describe('orderCredentials scales with pool size', () => {
  it('is not quadratic: t(4000) / t(1000) stays under 9 and t(2000) under 50 ms', () => {
    const small = bestMs(1000, 20);
    const medium = bestMs(2000, 20);
    const large = bestMs(4000, 20);
    const ratio = large / small;
    console.info(
      `orderCredentials ${process.env.PERF_SUBJECT ?? 'current'}: ` +
        `n=1000 ${small.toFixed(3)} ms, n=2000 ${medium.toFixed(3)} ms, ` +
        `n=4000 ${large.toFixed(3)} ms, ratio ${ratio.toFixed(2)}`,
    );
    expect(ratio).toBeLessThan(RATIO_LIMIT);
    expect(medium).toBeLessThan(50);
  }, 120_000);
});
