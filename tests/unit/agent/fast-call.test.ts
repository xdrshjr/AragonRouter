import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { saveAgentConfig, loadAgentConfig, mergeAgentConfig } from '@/lib/agent/config';
import { callFastModel, callFastModelUnguarded } from '@/lib/agent/fast/call';
import { FastBreaker } from '@/lib/agent/fast/breaker';
import { resetFastBreakerForTests, fastBreaker } from '@/lib/agent/fast/breaker';
import { parseStrictJson } from '@/lib/agent/fast/json';
import { resetLearnedTokenFieldsForTests, tokenFieldFor } from '@/lib/agent/fast/payload';
import { listFastCandidates, resolveFastTarget } from '@/lib/agent/fast/target';
import type { FastCallInput } from '@/lib/agent/fast/types';
import type { ResolvedFastTarget } from '@/lib/agent/types';
import { prepareTestEnv } from '../test-helpers';
import { makePool, poolKeys } from '../provider-credentials/fixtures';
import {
  errorResponse,
  jsonResponse,
  makeRoute,
  recordingFetch,
  target,
} from '../relay-routing/fixtures';

const ANTHROPIC_OK = {
  content: [{ type: 'text', text: 'OK - on track.' }],
  usage: { input_tokens: 12, output_tokens: 5 },
};

function input(resolved: ResolvedFastTarget, fetchImpl: typeof fetch, patch: Partial<FastCallInput> = {}) {
  return {
    resolved,
    system: 'You review.',
    user: 'Goal: fix it',
    maxTokens: 64,
    timeoutMs: 5000,
    fetchImpl,
    ...patch,
  } satisfies FastCallInput;
}

function providerTarget(providerId: string, modelId = 'haiku-x'): ResolvedFastTarget {
  const resolved = resolveFastTarget({ kind: 'provider', providerId, modelId });
  if (!resolved) throw new Error('target did not resolve');
  return resolved;
}

function requestLogCount(): number {
  return Number(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM request_logs')?.n ?? 0);
}

beforeEach(() => {
  prepareTestEnv();
  resetFastBreakerForTests(new FastBreaker());
  resetLearnedTokenFieldsForTests();
});

describe('callFastModel through a provider pool (AC-27)', () => {
  it('sends the pooled upstream key and model, parses text and tokens, writes no request log', async () => {
    const pool = makePool({ keyCount: 1 });
    const upstream = recordingFetch([jsonResponse(ANTHROPIC_OK)]);
    const result = await callFastModel(input(providerTarget(pool.provider.id), upstream));
    expect(result).toMatchObject({ ok: true, text: 'OK - on track.', inputTokens: 12, outputTokens: 5 });
    const [sent] = upstream.calls;
    expect(sent?.headers.get('x-api-key')).toBe(pool.keys[0]);
    expect(sent?.headers.get('x-api-key')).not.toMatch(/^ar-/);
    expect(sent?.body).toMatchObject({ model: 'haiku-x', max_tokens: 64, temperature: 0 });
    expect(sent?.body.tools).toBeUndefined();
    expect(JSON.stringify(sent?.body)).not.toContain('<aragon_agent');
    expect(requestLogCount()).toBe(0);
  });

  it('redacts every attempted key out of the failure detail', async () => {
    const pool = makePool({ keyCount: 2 });
    const echo = (key: string) => errorResponse({ error: { message: `invalid key ${key}` } }, 401);
    const upstream = recordingFetch([echo(pool.keys[0] as string), echo(pool.keys[1] as string)]);
    const result = await callFastModel(input(providerTarget(pool.provider.id), upstream));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    for (const key of pool.keys) expect(result.detail).not.toContain(key);
    expect(result.detail.length).toBeLessThanOrEqual(200);
    expect(requestLogCount()).toBe(0);
  });

  it('classifies an unreadable answer as bad_response and a hung upstream as timeout', async () => {
    const pool = makePool({ keyCount: 1 });
    const resolved = providerTarget(pool.provider.id);
    const garbage = recordingFetch([new Response('not json', { status: 200 })]);
    const bad = await callFastModelUnguarded(input(resolved, garbage));
    expect(bad).toMatchObject({ ok: false, reason: 'bad_response' });
    const hung = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    const slow = await callFastModelUnguarded(input(resolved, hung, { timeoutMs: 40 }));
    expect(slow).toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('reports aborted when the caller cancels', async () => {
    const pool = makePool({ keyCount: 1 });
    const controller = new AbortController();
    const hung = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    const pending = callFastModelUnguarded(
      input(providerTarget(pool.provider.id), hung, { signal: controller.signal, timeoutMs: 5000 }),
    );
    setTimeout(() => controller.abort(), 20);
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
  });

  it('answers no_target for an unresolvable target', async () => {
    const pool = makePool({ keyCount: 1 });
    const resolved = providerTarget(pool.provider.id);
    const missing = { ...resolved, target: { kind: 'provider' as const, providerId: 'gone', modelId: 'm' } };
    const result = await callFastModelUnguarded(input(missing, recordingFetch([])));
    expect(result).toMatchObject({ ok: false, reason: 'no_target' });
  });
});

describe('OpenAI token field learning', () => {
  it('retries once with max_completion_tokens and remembers it', async () => {
    const pool = makePool({ keyCount: 1, protocol: 'openai', baseUrl: 'https://oa.test/v1' });
    const upstream = recordingFetch([
      errorResponse({ error: { message: "Unsupported parameter: 'max_tokens'. Use max_completion_tokens" } }, 400),
      jsonResponse({ choices: [{ message: { content: 'fine' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
    ]);
    const resolved = providerTarget(pool.provider.id, 'o-mini');
    const result = await callFastModelUnguarded(input(resolved, upstream));
    expect(result).toMatchObject({ ok: true, text: 'fine', inputTokens: 3, outputTokens: 1 });
    expect(upstream.calls[0]?.body.max_tokens).toBe(64);
    expect(upstream.calls[1]?.body.max_completion_tokens).toBe(64);
    expect(tokenFieldFor(pool.provider.id, 'o-mini')).toBe('max_completion_tokens');
    const second = recordingFetch([jsonResponse({ choices: [{ message: { content: 'again' } }] })]);
    await callFastModelUnguarded(input(resolved, second));
    expect(second.calls[0]?.body.max_completion_tokens).toBe(64);
  });
});

describe('route targets (AC-29 / AC-60)', () => {
  it('uses the target upstream model, never the route system prompt, and fails over on 5xx', async () => {
    const first = makePool({ keyCount: 1, name: 'first', baseUrl: 'https://first.test' });
    const second = makePool({
      keyCount: 1,
      name: 'second',
      baseUrl: 'https://second.test',
      keys: poolKeys(1, 'sk-second'),
    });
    makeRoute({
      publicModelId: 'fast-pool',
      maxAttempts: 2,
      systemPrompt: 'ROUTE-SYSTEM-PROMPT',
      targets: [target(first.provider, 'up-a'), target(second.provider, 'up-b')],
    });
    const resolved = resolveFastTarget({ kind: 'route', publicModelId: 'fast-pool' });
    expect(resolved).toMatchObject({ label: 'fast-pool', protocol: 'anthropic' });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'down' } }, 503),
      jsonResponse(ANTHROPIC_OK),
    ]);
    const result = await callFastModel(input(resolved as ResolvedFastTarget, upstream));
    expect(result.ok).toBe(true);
    expect(upstream.calls.map((c) => new URL(c.url).host)).toEqual(['first.test', 'second.test']);
    expect(upstream.calls.map((c) => c.body.model)).toEqual(['up-a', 'up-b']);
    for (const call of upstream.calls) {
      expect(JSON.stringify(call.body)).not.toContain('ROUTE-SYSTEM-PROMPT');
      expect(JSON.stringify(call.body)).not.toContain('fast-pool');
    }
    const states = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM model_route_state');
    expect(Number(states?.n)).toBeGreaterThan(0);
    expect(requestLogCount()).toBe(0);
  });

  it('lists candidates capped by the route maxAttempts and rejects disabled routes', () => {
    const pool = makePool({ keyCount: 1 });
    makeRoute({
      publicModelId: 'one-shot',
      maxAttempts: 1,
      targets: [target(pool.provider, 'a'), target(makePool({ keyCount: 1, name: 'p2' }).provider, 'b')],
    });
    const resolved = resolveFastTarget({ kind: 'route', publicModelId: 'one-shot' }) as ResolvedFastTarget;
    expect(listFastCandidates(resolved)).toHaveLength(1);
    expect(resolveFastTarget({ kind: 'route', publicModelId: 'nope' })).toBeNull();
    expect(resolveFastTarget(null)).toBeNull();
  });
});

describe('circuit breaker integration (AC-28)', () => {
  it('opens after five failing calls and then refuses without upstream traffic', async () => {
    const pool = makePool({ keyCount: 1 });
    const resolved = providerTarget(pool.provider.id);
    const failing = recordingFetch(
      Array.from({ length: 12 }, () => errorResponse({ error: { message: 'boom' } }, 500)),
    );
    for (let i = 0; i < 5; i += 1) {
      expect((await callFastModel(input(resolved, failing))).ok).toBe(false);
    }
    const callsBefore = failing.calls.length;
    const refused = await callFastModel(input(resolved, failing));
    expect(refused).toMatchObject({ ok: false, reason: 'breaker_open' });
    expect(failing.calls.length).toBe(callsBefore);
    expect(fastBreaker().snapshot(loadAgentConfig().breaker).state).toBe('open');
    const unguarded = await callFastModelUnguarded(
      input(resolved, recordingFetch([jsonResponse(ANTHROPIC_OK)])),
    );
    expect(unguarded.ok).toBe(true);
    expect(fastBreaker().snapshot(loadAgentConfig().breaker).state).toBe('open');
  });

  it('honours the configured threshold', async () => {
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { breaker: { maxConsecutiveFailures: 2 } }));
    const pool = makePool({ keyCount: 1 });
    const resolved = providerTarget(pool.provider.id);
    const failing = recordingFetch(
      Array.from({ length: 6 }, () => errorResponse({ error: { message: 'boom' } }, 500)),
    );
    await callFastModel(input(resolved, failing));
    await callFastModel(input(resolved, failing));
    expect(await callFastModel(input(resolved, failing))).toMatchObject({ reason: 'breaker_open' });
  });
});

describe('parseStrictJson', () => {
  it('accepts objects, fences and chatter; rejects arrays, scalars and oversize input', () => {
    expect(parseStrictJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseStrictJson('```json\n{"proposals":[]}\n```')).toEqual({ proposals: [] });
    expect(parseStrictJson('Sure! {"a":{"b":2}} hope it helps')).toEqual({ a: { b: 2 } });
    expect(parseStrictJson('[1,2]')).toBeNull();
    expect(parseStrictJson('"x"')).toBeNull();
    expect(parseStrictJson('nope')).toBeNull();
    expect(parseStrictJson(`{"a":"${'x'.repeat(100)}"}`, 50)).toBeNull();
  });
});

describe('fast/** dependency guard (AC-60)', () => {
  const dir = fileURLToPath(new URL('../../../src/lib/agent/fast/', import.meta.url));

  it('never imports the relay entry points, so a fast call cannot be augmented or logged', () => {
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const imports = readFileSync(`${dir}${name}`, 'utf8')
        .split('\n')
        .filter((line) => /^\s*(import|export)\b.*\bfrom\b/.test(line) || /^\s*\} from /.test(line));
      for (const line of imports) {
        expect(line, name).not.toMatch(/@\/lib\/proxy|@\/lib\/route-relay|@\/lib\/logs/);
      }
    }
  });
});
