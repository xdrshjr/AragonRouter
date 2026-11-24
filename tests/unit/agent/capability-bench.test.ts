import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { beginAgentTurn } from '@/lib/agent/pipeline';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { setupReadyMedia } from './capability/helpers';
import { percentiles } from './helpers/bench-fixtures';

/**
 * AC-CA-23 (spec CA 8.4): what capability awareness costs on the hot path. Runs only with
 * `AGENT_BENCH=1` because wall-clock numbers do not belong in an always-on assertion:
 *
 *   AGENT_BENCH=1 npx vitest run tests/unit/agent/capability-bench.test.ts
 *
 * Four paths of `beginAgentTurn`:
 *  - `off`      capability awareness is off and so is everything else: plan `ok:false`;
 *  - `idle`     awareness on, no keyword in the request: the whole "plan -> parse -> no intent
 *               -> passthrough" path, including the response tap (spec CA RV-9);
 *  - `intent`   awareness on, a strong intent: availability lookup, a signed pass, card text;
 *  - `repeat`   the same intent again inside the availability cache window.
 */
const ITERATIONS = 400;
const RUN = process.env.AGENT_BENCH === '1';

let userId = '';

function begin(text: string, tools = true) {
  const body: Record<string, unknown> = {
    model: 'claude-test',
    max_tokens: 64,
    messages: [{ role: 'user', content: text }],
    ...(tools ? { tools: [{ name: 'Bash' }] } : {}),
  };
  return beginAgentTurn({
    protocol: 'anthropic',
    request: new Request('https://gw.test/api/v1/messages', { method: 'POST', headers: { host: 'gw.test' } }),
    body,
    apiKeyId: 'key-bench',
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

/**
 * Round-2 shape (`menu` and `failureRecovery` off): every path here measures a round-2 hot path,
 * so the deterministic menu must not add its own block to the `idle` sample (spec CG AC-CG-19
 * measures the same non-arrival path).
 */
function configure(capability: boolean): void {
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      defaults: { reflection: capability },
      capability: {
        enabled: capability,
        menu: { enabled: false },
        failureRecovery: { enabled: false },
      },
    }),
  );
}

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 60_000 }));
});

afterEach(() => bookkeeping().flush());

describe.skipIf(!RUN)('capability awareness hot path (AC-CA-23)', () => {
  it('prints the cost of the four paths and keeps them under the loose bound', () => {
    configure(false);
    begin('warm up');
    const off = percentiles(sample((i) => expect(begin(`fix the failing test ${i}`).active).toBe(false)));

    configure(true);
    resetAvailabilityCacheForTests();
    begin('warm up');
    const idle = percentiles(sample((i) => expect(begin(`fix the failing test ${i}`).applied).toBeNull()));

    const intent = percentiles(
      sample((i) => {
        resetAvailabilityCacheForTests();
        resetCapabilityStatesForTests();
        expect(begin(`帮我画一张赛博朋克风格的猫 ${i}`).applied).toBe('c1');
      }),
    );
    const repeat = percentiles(sample((i) => expect(begin(`帮我画一张猫 ${i}`).applied).toBe('c1')));

    // The round-3 arrival menu: the same request shape as `idle`, but the task reaches the router
    // and nothing more specific speaks for it (spec CG 8.3: printed, never gated).
    saveAgentConfig(
      mergeAgentConfig(loadAgentConfig(), {
        capability: {
          menu: { enabled: true, maxIds: 3 },
          failureRecovery: { enabled: true },
        },
      }),
    );
    resetCapabilityStatesForTests();
    const arrival = percentiles(
      sample((i) => {
        resetCapabilityStatesForTests();
        expect(begin(`build a landing page for a coffee shop ${i}`).applied).toBe('c1');
      }),
    );

    const rows = { off, idle, arrival, intent, repeat };
    console.log(
      `[capability-bench] ms p50/p95/p99 ${Object.entries(rows)
        .map(([name, row]) => `${name}=${row.p50.toFixed(3)}/${row.p95.toFixed(3)}/${row.p99.toFixed(3)}`)
        .join('  ')}`,
    );
    console.log(
      `[capability-bench] p95 delta vs off: idle +${(idle.p95 - off.p95).toFixed(3)} ms, ` +
        `intent +${(intent.p95 - off.p95).toFixed(3)} ms (cold availability), ` +
        `arrival(menu) +${(arrival.p95 - off.p95).toFixed(3)} ms, ` +
        `repeat +${(repeat.p95 - off.p95).toFixed(3)} ms`,
    );
    for (const row of Object.values(rows)) expect(row.p95).toBeLessThan(60);
  });
});

describe('capability awareness hot path, always on', () => {
  it('never adds anything for a request without intent (zero bytes, zero rows)', () => {
    configure(true);
    const turn = begin('fix the failing test');
    expect(turn.applied).toBeNull();
    expect(JSON.stringify(turn.body)).not.toContain('aragon');
  });

  it('adds only the menu when the round-3 closure is on and nothing else speaks (AC-CG-01)', () => {
    saveAgentConfig(
      mergeAgentConfig(loadAgentConfig(), {
        enabled: true,
        defaults: { reflection: true },
        capability: {
          enabled: true,
          menu: { enabled: true, maxIds: 3 },
          failureRecovery: { enabled: true },
        },
      }),
    );
    const turn = begin('build a landing page for a coffee shop');
    // The body is JSON, so the envelope's quoting is escaped; assert on the words it carries.
    const body = JSON.stringify(turn.body);
    expect(body).toContain('AragonRouter can also do these over HTTP for this task');
    expect(body).toContain("Use one only if the user's task needs it.");
    expect(body).not.toContain('arp1.');
  });
});
