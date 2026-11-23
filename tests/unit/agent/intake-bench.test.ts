import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetIntakeGuardsForTests } from '@/lib/agent/capability/intake/guard';
import { resetIntakeMemoryForTests } from '@/lib/agent/capability/intake/memory';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { beginAgentTurn } from '@/lib/agent/pipeline';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_OPENAI_KEY } from '../test-helpers';
import { setupReadyMedia } from './capability/helpers';
import { percentiles } from './helpers/bench-fixtures';

/**
 * AC-CA2-22 (spec CA2 15.8.2): what task intake costs on the hot path. Runs only with
 * `AGENT_BENCH=1`, like the first round's benchmark:
 *
 *   AGENT_BENCH=1 npx vitest run tests/unit/agent/intake-bench.test.ts
 *
 * Three paths of `beginAgentTurn`, each against the same request with the round-2 switches off:
 *  - `not_arrival`  a tool-result tail: only a tail-kind check and one map read may be added;
 *  - `early_exit`   a new task from a client with no tool that can POST: the gates veto at once;
 *  - `wait_sync`    a new task, lexicon blind, fast model configured: the synchronous part up to
 *                   the returned ticket (the wait itself is the model's latency, not ours).
 */
const ITERATIONS = 400;
const RUN = process.env.AGENT_BENCH === '1';
const TARGETS = { not_arrival: 0.02, early_exit: 0.05, wait_sync: 0.3 };

let userId = '';

function begin(messages: unknown[], tools: unknown[], key = 'key-bench') {
  const body: Record<string, unknown> = {
    model: 'claude-test',
    max_tokens: 64,
    messages,
    ...(tools.length > 0 ? { tools } : {}),
  };
  return beginAgentTurn({
    protocol: 'anthropic',
    request: new Request('https://gw.test/api/v1/messages', { method: 'POST', headers: { host: 'gw.test' } }),
    body,
    apiKeyId: key,
    ownerUserId: userId,
    conversationHint: null,
  });
}

function sample(run: (index: number) => void): number[] {
  const out: number[] = [];
  for (let index = 0; index < ITERATIONS; index += 1) {
    const started = performance.now();
    run(index);
    out.push(performance.now() - started);
  }
  return out;
}

function configure(intakeOn: boolean): void {
  const provider = createProvider({
    name: 'fast',
    protocol: 'openai',
    baseUrl: 'https://fast.example/v1/',
    apiKey: UPSTREAM_OPENAI_KEY,
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' } },
      quotas: { fastCallsPerUserPerDay: 0 },
      capability: { enabled: true, intake: { enabled: intakeOn, followThrough: intakeOn } },
    }),
  );
  upsertModelPolicy('claude-test', { reflection: true });
}

function resetAll(): void {
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetSkipCountersForTests();
  resetIntakeGuardsForTests();
  resetIntakeMemoryForTests();
}

const BASH = [{ name: 'Bash' }];
const toolTail = (index: number): unknown[] => [
  { role: 'user', content: `Refactor module ${index} to use iterators` },
  { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] },
];
const newTask = (index: number): unknown[] => [{ role: 'user', content: `Build a landing page number ${index}` }];

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 60_000 }));
  resetAll();
});

afterEach(() => bookkeeping().flush());

function measure(intakeOn: boolean): Record<keyof typeof TARGETS, ReturnType<typeof percentiles>> {
  configure(intakeOn);
  resetAll();
  begin(toolTail(0), BASH);
  const notArrival = percentiles(sample((i) => void begin(toolTail(i), BASH)));
  const earlyExit = percentiles(sample((i) => void begin(newTask(i), [])));
  const waitSync = percentiles(
    sample((i) => {
      resetIntakeGuardsForTests();
      resetIntakeMemoryForTests();
      void begin(newTask(i + 1000), BASH, `key-${i}`);
    }),
  );
  return { not_arrival: notArrival, early_exit: earlyExit, wait_sync: waitSync };
}

describe.skipIf(!RUN)('task intake hot path (AC-CA2-22)', () => {
  it('prints the cost of the three paths against the round-1 behaviour', () => {
    const base = measure(false);
    const on = measure(true);
    const lines = (Object.keys(TARGETS) as (keyof typeof TARGETS)[]).map((name) => {
      const delta = on[name].p95 - base[name].p95;
      return `${name}: off p95 ${base[name].p95.toFixed(3)} ms, on p95 ${on[name].p95.toFixed(3)} ms, ` +
        `delta ${delta.toFixed(3)} ms (target < ${TARGETS[name]})`;
    });
    console.log(`[intake-bench]\n${lines.join('\n')}`);
    for (const name of Object.keys(TARGETS) as (keyof typeof TARGETS)[]) {
      expect(on[name].p95).toBeLessThan(60);
    }
  });
});

describe('task intake hot path, always on', () => {
  it('leaves a request with a tool-result tail exactly as the round-1 path (no state written)', () => {
    configure(true);
    const turn = begin(toolTail(1), BASH);
    expect(turn.preflight).toBeNull();
    expect(turn.applied).toBeNull();
  });
});
