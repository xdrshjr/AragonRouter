import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { resetIndexCachesForTests } from '@/lib/agent/gene/index-cache';
import { invalidateGuidanceCache } from '@/lib/agent/guidance/cache';
import { createGuidance } from '@/lib/agent/guidance/repository';
import { beginAgentTurn } from '@/lib/agent/pipeline';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetAgentQueueForTests } from '@/lib/agent/queue';
import { resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import { resetPreflightForTests } from '@/lib/agent/reflection/preflight';
import { resetConversationStatesForTests } from '@/lib/agent/reflection/state';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { prepareTestEnv } from '../test-helpers';
import {
  benchBody,
  configureBench,
  enableBenchModel,
  installBenchProviders,
  percentiles,
  seedHeavyUser,
} from './helpers/bench-fixtures';

/**
 * Hot-path budget (spec P2-8, AC-71). The always-on assertion is deliberately loose (4x the
 * 15 ms target) so a busy CI box cannot turn it red; the strict numbers are printed only when
 * `AGENT_BENCH=1`.
 */
const ITERATIONS = 200;
const LOOSE_P95_MS = 60;

let userId = '';
const GUIDANCE_TOPICS = ['git', 'tests', 'lint', 'docker', 'sql', 'react', 'api', 'cache', 'auth', 'logs'];

/** The full 100 entry set of spec P3-14.2 (AC-97): ten `always` rules plus ninety by topic. */
function seedGuidance(): void {
  for (let i = 0; i < AGENT_LIMITS.guidanceCap; i += 1) {
    const topic = GUIDANCE_TOPICS[i % GUIDANCE_TOPICS.length] as string;
    createGuidance(
      {
        title: `House rule ${i} for ${topic}`,
        body: `For ${topic} work number ${i}: follow the team convention and keep the change small.`,
        tags: [topic],
        always: i < 3,
      },
      'admin-bench',
    );
  }
  invalidateGuidanceCache();
}

function begin(body: Record<string, unknown>) {
  return beginAgentTurn({
    protocol: 'anthropic',
    request: new Request('http://localhost/api/v1/messages', { method: 'POST' }),
    body,
    apiKeyId: 'key-bench',
    ownerUserId: userId,
    conversationHint: null,
  });
}

function sampleMs(run: (index: number) => void): number[] {
  const samples: number[] = [];
  for (let i = 0; i < ITERATIONS; i += 1) {
    const started = performance.now();
    run(i);
    samples.push(performance.now() - started);
  }
  return samples;
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetIndexCachesForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 60_000 }));
  resetPendingReviewsForTests();
  resetConversationStatesForTests();
  resetAgentQueueForTests();
  resetPreflightForTests();
});

afterEach(() => {
  bookkeeping().flush();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('hot path budget (AC-71)', () => {
  it('keeps beginAgentTurn under the loose P95 for a heavy user with preflight off', () => {
    installBenchProviders(false);
    ({ userId } = seedHeavyUser());
    configureBench({ enabled: true });
    enableBenchModel(false);
    begin(benchBody('warm the index')); // the first call builds the per-user index
    const samples = sampleMs((i) => {
      const turn = begin(benchBody(`fix the failing git tests ${i}`));
      expect(turn.active).toBe(true);
    });
    const { p95 } = percentiles(samples);
    expect(p95).toBeLessThan(LOOSE_P95_MS);
  });

  it('stays inside the loose P95 with 100 guidance entries switched on (AC-97)', () => {
    installBenchProviders(false);
    ({ userId } = seedHeavyUser());
    configureBench({ enabled: true, guidance: { enabled: true } });
    enableBenchModel(false);
    seedGuidance();
    begin(benchBody('warm the indexes'));
    const samples = sampleMs((i) => {
      const turn = begin(benchBody(`fix the failing git tests ${i}`));
      expect(turn.applied).toMatch(/o\d/);
    });
    expect(percentiles(samples).p95).toBeLessThan(LOOSE_P95_MS);
  });

  it('degrades to a partial retrieval, still injects, and stays inside the budget', () => {
    installBenchProviders(false);
    ({ userId } = seedHeavyUser());
    configureBench({ enabled: true });
    enableBenchModel(false);
    begin(benchBody('warm the index'));
    bookkeeping().flush();
    let fakeNow = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      fakeNow += AGENT_LIMITS.searchBudgetMs + 1;
      return fakeNow;
    });
    const startedAt = Date.now();
    const turn = begin(benchBody('slow retrieval please, git tests'));
    const elapsed = Date.now() - startedAt;
    vi.restoreAllMocks();
    bookkeeping().flush();
    expect(turn.applied).not.toBeNull();
    expect(elapsed).toBeLessThan(AGENT_LIMITS.searchBudgetMs + 50);
    const rows = queryAll<{ detail_json: string }>(
      "SELECT detail_json FROM agent_runs WHERE kind = 'inject' ORDER BY created_at DESC LIMIT 1",
    );
    expect(JSON.parse(rows[0]?.detail_json ?? '{}')).toMatchObject({ partial: true });
  });
});

/** Opt-in: `AGENT_BENCH=1 npx vitest run tests/unit/agent/hotpath-budget.test.ts`. */
describe.runIf(process.env.AGENT_BENCH === '1')('hot path benchmark (AGENT_BENCH=1)', () => {
  it('prints p50 / p95 / p99 / max for off, preflight-off and preflight-on (stub 0 ms)', async () => {
    installBenchProviders(true);
    ({ userId } = seedHeavyUser());
    enableBenchModel(true);
    const rows: Record<string, ReturnType<typeof percentiles>> = {};

    const baseline = sampleMs((i) => {
      JSON.stringify(benchBody(`baseline ${i}`));
    });
    rows['baseline (no agent call)'] = percentiles(baseline);

    configureBench({ enabled: false });
    rows['all off'] = percentiles(sampleMs((i) => begin(benchBody(`off ${i}`))));

    configureBench({ enabled: true, reflection: { mode: 'after', everyTurns: 1 } });
    begin(benchBody('warm the index'));
    rows['preflight off'] = percentiles(sampleMs((i) => begin(benchBody(`after ${i}`))));

    configureBench({ reflection: { mode: 'preflight', everyTurns: 1 } });
    const waits: number[] = [];
    for (let i = 0; i < ITERATIONS; i += 1) {
      const started = performance.now();
      const first = begin(benchBody(`preflight ${i}`));
      if (first.preflight) await first.preflight.run(undefined);
      waits.push(performance.now() - started);
    }
    rows['preflight on (stub 0 ms)'] = percentiles(waits);

    // Same configuration and the same 100 entries, only the switch differs: that is the cost.
    seedGuidance();
    configureBench({ reflection: { mode: 'after', everyTurns: 1 }, guidance: { enabled: false } });
    begin(benchBody('warm again'));
    rows['guidance off (100 entries stored)'] = percentiles(sampleMs((i) => begin(benchBody(`g-off ${i}`))));
    configureBench({ guidance: { enabled: true } });
    begin(benchBody('warm the guidance cache'));
    rows['guidance on (100 entries)'] = percentiles(sampleMs((i) => begin(benchBody(`g-on ${i}`))));
    const increment =
      (rows['guidance on (100 entries)']?.p95 ?? 0) - (rows['guidance off (100 entries stored)']?.p95 ?? 0);
    console.log(`guidance p95 increment: ${increment.toFixed(3)} ms (target < 3 ms)`);

    const table = Object.entries(rows).map(([name, p]) => ({
      scenario: name,
      p50: p.p50.toFixed(3),
      p95: p.p95.toFixed(3),
      p99: p.p99.toFixed(3),
      max: p.max.toFixed(3),
    }));
    console.table(table);
    expect(rows['all off']?.p95 ?? 99).toBeLessThan(1);
  }, 120_000);
});
