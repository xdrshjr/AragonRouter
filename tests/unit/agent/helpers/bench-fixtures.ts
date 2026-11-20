import { vi } from 'vitest';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { createGene } from '@/lib/agent/gene/repository';
import { createMemory } from '@/lib/agent/memory/repository';
import { upsertModelPolicy } from '@/lib/agent/policy-repo';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY, createMemberUser } from '../../test-helpers';

/** The "heavy user" of spec P2-8: 300 published genes, 500 memories, a 39-message agent loop. */
export const BENCH_MODEL = 'claude-bench';
export const BENCH_GENES = 300;
export const BENCH_MEMORIES = 500;

const TOPICS = ['git', 'tests', 'lint', 'docker', 'sql', 'react', 'api', 'cache', 'auth', 'logs'];

export function seedHeavyUser(): { userId: string } {
  const user = createMemberUser();
  for (let i = 0; i < BENCH_GENES; i += 1) {
    const topic = TOPICS[i % TOPICS.length] as string;
    createGene(
      user.id,
      {
        type: 'knowledge',
        name: `Gene ${i} about ${topic}`,
        purpose: `Handle ${topic} work number ${i}`,
        trigger: `when the task mentions ${topic} and step ${i}`,
        body: `For ${topic} case ${i}: check the failing output first, then change one thing at a time.`,
        tags: [topic, `case${i % 7}`],
      },
      { limits: { perUserCap: BENCH_GENES }, actor: 'user' },
    );
  }
  for (let i = 0; i < BENCH_MEMORIES; i += 1) {
    const topic = TOPICS[i % TOPICS.length] as string;
    createMemory(
      user.id,
      {
        title: `Note ${i} on ${topic}`,
        body: `The user prefers ${topic} approach ${i}; keep answers short and verify with tests.`,
        load: i < 5 ? 'pinned' : 'auto',
      },
      { perUserCap: BENCH_MEMORIES },
    );
  }
  return { userId: user.id };
}

/** `user, (assistant, user) x 19`: 12 tool_use/tool_result rounds and 7 text rounds, tail = tool_result. */
export function benchBody(goal: string): Record<string, unknown> {
  const messages: unknown[] = [{ role: 'user', content: goal }];
  for (let i = 0; i < 7; i += 1) {
    messages.push({ role: 'assistant', content: `Looking at step ${i} of the git and tests work.` });
    messages.push({ role: 'user', content: `Thanks, continue with step ${i + 1}.` });
  }
  for (let i = 0; i < 12; i += 1) {
    const call = { type: 'tool_use', id: `t${i}`, name: 'bash', input: { command: `npm test -- ${i}` } };
    messages.push({ role: 'assistant', content: [{ type: 'text', text: `Run ${i}` }, call] });
    const result = { type: 'tool_result', tool_use_id: `t${i}`, content: `ok ${i}`, is_error: i === 11 };
    messages.push({ role: 'user', content: [result] });
  }
  return { model: BENCH_MODEL, max_tokens: 64, messages };
}

export function configureBench(patch: Record<string, unknown>): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), patch));
}

/** Main upstream plus (optionally) a fast-model provider answered instantly by a stubbed fetch. */
export function installBenchProviders(withFastModel: boolean): void {
  createProvider({
    name: 'bench-main',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
  if (!withFastModel) return;
  const provider = createProvider({
    name: 'bench-fast',
    protocol: 'openai',
    baseUrl: 'https://fast.example/v1/',
    apiKey: UPSTREAM_OPENAI_KEY,
  });
  configureBench({
    fast: {
      target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' },
      preflightTimeoutMs: 2500,
    },
    quotas: { fastCallsPerUserPerDay: 0 },
  });
  vi.stubGlobal('fetch', (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: 'Re-read the last failure before editing again.' } }],
        usage: { prompt_tokens: 30, completion_tokens: 9 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch);
}

export function enableBenchModel(reflection: boolean): void {
  upsertModelPolicy(BENCH_MODEL, { gene: true, memory: true, reflection });
}

export interface Percentiles {
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export function percentiles(samples: readonly number[]): Percentiles {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (fraction: number): number =>
    sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted[sorted.length - 1] ?? 0 };
}
