import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { FastBreaker, fastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { agentQueue, resetAgentQueueForTests } from '@/lib/agent/queue';
import { pendingReviews, resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import {
  enterPreflight,
  preflightGuard,
  resetPreflightForTests,
} from '@/lib/agent/reflection/preflight';
import {
  conversationStates,
  resetConversationStatesForTests,
} from '@/lib/agent/reflection/state';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import {
  UPSTREAM_ANTHROPIC_KEY,
  UPSTREAM_OPENAI_KEY,
  createMemberUser,
  prepareTestEnv,
} from '../test-helpers';

const MODEL = 'claude-test';
const LIMIT_MS = 500;
const ADVICE = 'The tests fail twice: read the error before editing again.';

interface FastStub {
  mode: 'advice' | 'hang' | 'error';
  calls: number;
  aborted: number;
  returnedAt: number;
}

interface Main {
  bodies: string[];
  receivedAt: number[];
}

const fast: FastStub = { mode: 'advice', calls: 0, aborted: 0, returnedAt: 0 };
const main: Main = { bodies: [], receivedAt: [] };

function fastAnswer(): Response {
  const body = {
    choices: [{ message: { content: ADVICE } }],
    usage: { prompt_tokens: 40, completion_tokens: 12 },
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFastModel(): void {
  vi.stubGlobal('fetch', (async (url: unknown, init?: RequestInit) => {
    if (!String(url).includes('fast.example')) {
      throw new Error(`unexpected network call ${String(url)}`);
    }
    fast.calls += 1;
    if (fast.mode === 'error') return new Response('boom', { status: 500 });
    if (fast.mode === 'advice') {
      fast.returnedAt = Date.now();
      return fastAnswer();
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        fast.aborted += 1;
        reject(new DOMException('aborted', 'AbortError'));
      });
    });
  }) as typeof fetch);
}

const stubMain = (async (_url: unknown, init?: RequestInit) => {
  main.bodies.push(String(init?.body ?? ''));
  main.receivedAt.push(Date.now());
  const ok = { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } };
  return new Response(JSON.stringify(ok), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

function loopBody(goal: string, tail: 'tool_result' | 'text' = 'tool_result'): Record<string, unknown> {
  const call = { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'npm test' } };
  const messages: unknown[] = [
    { role: 'user', content: goal },
    { role: 'assistant', content: [call] },
  ];
  const result = { type: 'tool_result', tool_use_id: 't1', content: '1 failed', is_error: true };
  messages.push({ role: 'user', content: tail === 'tool_result' ? [result] : 'please continue' });
  return { model: MODEL, max_tokens: 64, messages };
}

function conversationOf(body: Record<string, unknown>) {
  const conv = parseConversation('anthropic', body);
  if (!conv) throw new Error('no conversation');
  return conv;
}

function keyOf(body: Record<string, unknown>): string {
  const key = conversationKey('key-1', conversationOf(body), null);
  if (!key) throw new Error('no conversation key');
  return key;
}

async function send(body: Record<string, unknown>, owner: string, signal?: AbortSignal) {
  const request = new Request('http://localhost/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client' },
    body: JSON.stringify(body),
    signal,
  });
  const startedAt = Date.now();
  const result = await relay({
    protocol: 'anthropic',
    request,
    body,
    apiKeyId: 'key-1',
    ownerUserId: owner,
    fetchImpl: stubMain,
  });
  const text = await result.response.text();
  return { result, text, elapsedMs: Date.now() - startedAt };
}

function setup(reflection: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): void {
  const provider = createProvider({
    name: 'fast',
    protocol: 'openai',
    baseUrl: 'https://fast.example/v1/',
    apiKey: UPSTREAM_OPENAI_KEY,
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: {
        target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' },
        preflightTimeoutMs: LIMIT_MS,
        timeoutMs: 5000,
      },
      reflection: { mode: 'preflight', everyTurns: 1, ...reflection },
      ...extra,
    }),
  );
  upsertModelPolicy(MODEL, { reflection: true });
}

function reflectionRows(): { status: string; detail_json: string }[] {
  bookkeeping().flush();
  return queryAll("SELECT status, detail_json FROM agent_runs WHERE kind = 'reflection'");
}

function skipReasons(): string[] {
  return skipCounters().snapshot().map((row) => row.reason);
}

function nothingParked(body: Record<string, unknown>): boolean {
  const taken = pendingReviews().take(keyOf(body), conversationOf(body));
  return 'dropped' in taken && taken.dropped === 'none';
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  resetFastBreakerForTests(new FastBreaker());
  resetLearnedTokenFieldsForTests();
  resetPendingReviewsForTests();
  resetConversationStatesForTests();
  resetAgentQueueForTests();
  resetPreflightForTests();
  Object.assign(fast, { mode: 'advice', calls: 0, aborted: 0, returnedAt: 0 });
  main.bodies = [];
  main.receivedAt = [];
  createProvider({
    name: 'a',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
  stubFastModel();
});

afterEach(() => {
  bookkeeping().flush();
  vi.unstubAllGlobals();
});

describe('preflight through relay() (AC-64)', () => {
  it('puts the fresh advice into this very request, after the review returned', async () => {
    setup();
    const user = createMemberUser();
    const body = loopBody('fix the failing tests');
    const { result } = await send(body, user.id);
    await agentQueue().idle();
    expect(fast.calls).toBe(1);
    expect(main.bodies).toHaveLength(1);
    expect(main.bodies[0]).toContain('<aragon_agent');
    expect(main.bodies[0]).toContain(ADVICE);
    expect(main.receivedAt[0] ?? 0).toBeGreaterThanOrEqual(fast.returnedAt);
    expect(result.response.headers.get('x-aragon-agent')).toMatch(/^reflection; wait=\d+$/);
    const rows = reflectionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('advice');
    expect(JSON.parse(rows[0]?.detail_json ?? '{}')).toMatchObject({ mode: 'preflight' });
    expect(nothingParked(body)).toBe(true);
    expect(agentQueue().depth).toBe(0);
  });

  it('updates the conversation state like an asynchronous review (RV2-2)', async () => {
    setup();
    const user = createMemberUser();
    const body = loopBody('state goal');
    await send(body, user.id);
    expect(conversationStates().get(keyOf(body))).toMatchObject({
      reviews: 1,
      lastReviewTurn: 2,
      inFlight: false,
    });
  });

  it('never reviews a conversation both ways: the finished response queues nothing', async () => {
    setup();
    const user = createMemberUser();
    await send(loopBody('exclusive goal'), user.id);
    await agentQueue().idle();
    expect(fast.calls).toBe(1);
    expect(reflectionRows()).toHaveLength(1);
  });
});

describe('preflight bounds (AC-65)', () => {
  it('forwards without advice when the review is slower than the limit, as a timeout', async () => {
    fast.mode = 'hang';
    setup();
    const user = createMemberUser();
    const body = loopBody('slow goal');
    const { elapsedMs } = await send(body, user.id);
    expect(elapsedMs).toBeGreaterThanOrEqual(LIMIT_MS - 20);
    expect(elapsedMs).toBeLessThan(LIMIT_MS + 400);
    expect(fast.aborted).toBe(1);
    expect(main.bodies[0]).not.toContain('<aragon_agent');
    expect(reflectionRows().map((row) => row.status)).toEqual(['timeout']);
    expect(nothingParked(body)).toBe(true);
    expect(conversationStates().get(keyOf(body)).inFlight).toBe(false);
  });

  it('does not feed the shared breaker with its own timer, then cools down (RV2-3)', async () => {
    fast.mode = 'hang';
    setup();
    const user = createMemberUser();
    for (let i = 0; i < 5; i += 1) await send(loopBody(`slow ${i}`), user.id);
    const settings = loadAgentConfig().breaker;
    expect(fastBreaker().snapshot(settings)).toMatchObject({ state: 'closed', failures: 0 });
    const before = fast.calls;
    const { elapsedMs } = await send(loopBody('after the streak'), user.id);
    expect(fast.calls).toBe(before);
    expect(elapsedMs).toBeLessThan(LIMIT_MS / 2);
    expect(skipReasons()).toContain('preflight_slow');
    expect(preflightGuard('fast / fast-x').isCooling()).toBe(true);
  });

  it('still lets a real channel failure feed the breaker', async () => {
    fast.mode = 'error';
    setup();
    const user = createMemberUser();
    await send(loopBody('broken fast model'), user.id);
    expect(fastBreaker().snapshot(loadAgentConfig().breaker).failures).toBe(1);
    expect(main.bodies[0]).not.toContain('<aragon_agent');
  });

  it('does not call the fast model or wait when the breaker is open', async () => {
    setup();
    const settings = loadAgentConfig().breaker;
    for (let i = 0; i < settings.maxConsecutiveFailures; i += 1) {
      fastBreaker().recordFailure('upstream_error', settings);
    }
    const user = createMemberUser();
    const { elapsedMs } = await send(loopBody('open breaker'), user.id);
    expect(fast.calls).toBe(0);
    expect(elapsedMs).toBeLessThan(LIMIT_MS / 2);
  });

  it('does not wait for a request that ends in user text', async () => {
    setup();
    const user = createMemberUser();
    await send(loopBody('text tail', 'text'), user.id);
    expect(fast.calls).toBe(0);
    expect(main.bodies).toHaveLength(1);
  });

  it('does not wait when too many waits are already in flight (preflight_busy)', async () => {
    setup();
    for (let i = 0; i < 8; i += 1) enterPreflight();
    const user = createMemberUser();
    await send(loopBody('busy'), user.id);
    expect(fast.calls).toBe(0);
    expect(skipReasons()).toContain('preflight_busy');
  });

  it('does not wait once the daily allowance is used up', async () => {
    setup({}, { quotas: { fastCallsPerUserPerDay: 1 } });
    const user = createMemberUser();
    await send(loopBody('first'), user.id);
    await send(loopBody('second'), user.id);
    expect(fast.calls).toBe(1);
    expect(skipReasons()).toContain('quota_exhausted');
  });

  it('respects the per-conversation review cap', async () => {
    setup({ maxPerConversation: 1 });
    const user = createMemberUser();
    const body = loopBody('capped');
    await send(body, user.id);
    await send(body, user.id);
    expect(fast.calls).toBe(1);
  });
});

describe('preflight abort (AC-66)', () => {
  it('stops the review when the client disconnects, writes no row and does not throw', async () => {
    fast.mode = 'hang';
    setup();
    const user = createMemberUser();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 60);
    await send(loopBody('abort goal'), user.id, controller.signal).catch(() => undefined);
    expect(fast.aborted).toBe(1);
    expect(reflectionRows()).toHaveLength(0);
    expect(skipReasons()).toContain('preflight_aborted');
  });
});
