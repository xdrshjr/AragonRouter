import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as postFeedback } from '@/app/api/me/agent/runs/[id]/feedback/route';
import { execute, queryAll, queryOne } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { conversationKey, prefixHash } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { FastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { agentQueue, resetAgentQueueForTests } from '@/lib/agent/queue';
import { pendingReviews, resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import { resetPreflightForTests } from '@/lib/agent/reflection/preflight';
import { resetConversationStatesForTests } from '@/lib/agent/reflection/state';
import { adviceDelivery, adviceTallySince } from '@/lib/agent/run-feedback';
import { insertRun } from '@/lib/agent/runs';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import {
  UPSTREAM_ANTHROPIC_KEY,
  UPSTREAM_OPENAI_KEY,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../test-helpers';

const MODEL = 'claude-test';
const ADVICE = 'The tests fail twice: read the error before editing again.';
const NOW = 1_000_000;

describe('adviceDelivery (spec P3-8, RV3-3)', () => {
  it('tells delivered, waiting, undelivered and legacy rows apart', () => {
    expect(adviceDelivery({ delivered: true }, NOW)).toBe('delivered');
    expect(adviceDelivery({ delivered: false, expiresAt: NOW + 1 }, NOW)).toBe('waiting');
    expect(adviceDelivery({ delivered: false, expiresAt: NOW }, NOW)).toBe('undelivered');
    expect(adviceDelivery({ delivered: false }, NOW)).toBe('undelivered');
    expect(adviceDelivery({ advice: 'x' }, NOW)).toBe('legacy');
  });
});

describe('feedback on delivery states (AC-95)', () => {
  let owner = '';
  beforeEach(() => {
    prepareTestEnv();
    resetPrefsCacheForTests();
    owner = createMemberUser('delivery-owner').id;
  });

  function advice(detail: Record<string, unknown>): string {
    return insertRun({ userId: owner, kind: 'reflection', status: 'advice', detail: { advice: 'a', ...detail } });
  }

  async function rate(id: string): Promise<Response> {
    return postFeedback(
      jsonRequest(`http://localhost/api/me/agent/runs/${id}/feedback`, {
        headers: memberHeaders({ id: owner }),
        body: { verdict: 'helpful' },
      }),
      routeContext({ id }),
    );
  }

  it('refuses a rating while the advice waits, and after it expired undelivered', async () => {
    const waiting = advice({ delivered: false, expiresAt: Date.now() + 60_000 });
    const response = await rate(waiting);
    expect(response.status).toBe(409);
    const body = await readJson<{ error: { code: string; details: { reason: string } } }>(response);
    expect(body.error.code).toBe('AGENT_CONFLICT');
    expect(body.error.details.reason).toBe('awaiting_delivery');
    const expired = advice({ delivered: false, expiresAt: Date.now() - 1 });
    const second = await readJson<{ error: { details: { reason: string } } }>(await rate(expired));
    expect(second.error.details.reason).toBe('not_delivered');
  });

  it('lets delivered and pre-iteration-3 rows be rated', async () => {
    expect((await rate(advice({ delivered: true }))).status).toBe(200);
    expect((await rate(advice({}))).status).toBe(200);
  });

  it('counts only delivered and legacy advice in the tally (integer json_extract)', () => {
    advice({ delivered: true });
    advice({});
    advice({ delivered: false, expiresAt: Date.now() + 60_000 });
    advice({ delivered: false, expiresAt: 1 });
    expect(adviceTallySince(0, owner)).toEqual({ helpful: 0, noise: 0, unrated: 2 });
  });
});

describe('the delivered bookkeeping item (R3-4)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('flips only the owner’s advice row and survives a damaged row', () => {
    const owner = createMemberUser('flip-owner').id;
    const other = createMemberUser('flip-other').id;
    const id = insertRun({ userId: owner, kind: 'reflection', status: 'advice', detail: { delivered: false } });
    const damaged = insertRun({ userId: owner, kind: 'reflection', status: 'advice' });
    execute('UPDATE agent_runs SET detail_json = ? WHERE id = ?', ['{not json', damaged]);
    const inject = insertRun({ userId: owner, kind: 'inject', status: 'ok', detail: {} });
    const buffer = new BookkeepingBuffer({ flushMs: 1000 });
    buffer.push({ kind: 'delivered', userId: other, runId: id });
    buffer.push({ kind: 'delivered', userId: owner, runId: damaged });
    buffer.push({ kind: 'delivered', userId: owner, runId: inject });
    buffer.push({ kind: 'delivered', userId: owner, runId: id });
    buffer.flush();
    expect(buffer.droppedCount).toBe(0);
    const detail = (row: string) =>
      JSON.parse(queryOne<{ detail_json: string }>('SELECT detail_json FROM agent_runs WHERE id = ?', [row])?.detail_json ?? '{}');
    expect(detail(id).delivered).toBe(true);
    expect(detail(inject).delivered).toBeUndefined();
  });
});

interface Upstream {
  status: number;
  bodies: string[];
}
const upstream: Upstream = { status: 200, bodies: [] };

const stubMain = (async (_url: unknown, init?: RequestInit) => {
  upstream.bodies.push(String(init?.body ?? ''));
  const ok = { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } };
  return new Response(JSON.stringify(upstream.status === 200 ? ok : { error: 'boom' }), {
    status: upstream.status,
    headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

function stubFast(): void {
  vi.stubGlobal('fetch', (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: ADVICE } }], usage: { prompt_tokens: 4, completion_tokens: 4 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch);
}

function loopBody(): Record<string, unknown> {
  const call = { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'npm test' } };
  const result = { type: 'tool_result', tool_use_id: 't1', content: '1 failed', is_error: true };
  return {
    model: MODEL,
    max_tokens: 64,
    messages: [
      { role: 'user', content: 'fix the failing tests' },
      { role: 'assistant', content: [call] },
      { role: 'user', content: [result] },
    ],
  };
}

async function send(body: Record<string, unknown>, owner: string) {
  const request = new Request('http://localhost/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client' },
    body: JSON.stringify(body),
  });
  const result = await relay({
    protocol: 'anthropic', request, body, apiKeyId: 'key-1', ownerUserId: owner, fetchImpl: stubMain,
  });
  await result.response.text();
  bookkeeping().flush();
}

function setup(mode: 'after' | 'preflight'): void {
  const provider = createProvider({
    name: 'fast', protocol: 'openai', baseUrl: 'https://fast.example/v1/', apiKey: UPSTREAM_OPENAI_KEY,
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' }, preflightTimeoutMs: 2000 },
      reflection: { mode, everyTurns: 1 },
    }),
  );
  upsertModelPolicy(MODEL, { reflection: true });
}

function adviceRows(): { id: string; detail: Record<string, unknown> }[] {
  bookkeeping().flush();
  return queryAll<{ id: string; detail_json: string }>(
    "SELECT id, detail_json FROM agent_runs WHERE kind = 'reflection' AND status = 'advice'",
  ).map((row) => ({ id: row.id, detail: JSON.parse(row.detail_json) }));
}

describe('delivery through relay() (AC-95)', () => {
  beforeEach(() => {
    prepareTestEnv();
    resetPolicyCachesForTests();
    resetPrefsCacheForTests();
    resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
    resetFastBreakerForTests(new FastBreaker());
    resetLearnedTokenFieldsForTests();
    resetPendingReviewsForTests();
    resetConversationStatesForTests();
    resetAgentQueueForTests();
    resetPreflightForTests();
    upstream.status = 200;
    upstream.bodies = [];
    createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
    stubFast();
  });

  afterEach(() => {
    bookkeeping().flush();
    vi.unstubAllGlobals();
  });

  it('flips a preflight advice to delivered once the upstream answered 2xx', async () => {
    setup('preflight');
    const user = createMemberUser();
    await send(loopBody(), user.id);
    await agentQueue().idle();
    const [row] = adviceRows();
    expect(upstream.bodies[0]).toContain(ADVICE);
    expect(row?.detail.delivered).toBe(true);
  });

  it('leaves a preflight advice undelivered when the upstream failed', async () => {
    setup('preflight');
    upstream.status = 503;
    const user = createMemberUser();
    await send(loopBody(), user.id);
    const [row] = adviceRows();
    expect(row?.detail.delivered).toBe(false);
    expect(adviceDelivery(row?.detail ?? {}, Date.now() + 1)).toBe('undelivered');
  });

  it('uses the pending review run id as the advice row id and delivers it on the next 2xx', async () => {
    setup('after');
    const user = createMemberUser();
    const body = loopBody();
    const conv = parseConversation('anthropic', body);
    if (!conv) throw new Error('no conversation');
    const key = conversationKey('key-1', conv, null);
    const runId = insertRun({
      userId: user.id, kind: 'reflection', status: 'advice',
      detail: { advice: ADVICE, delivered: false, expiresAt: Date.now() + 60_000 },
    });
    pendingReviews().put(
      {
        conversationKey: key ?? '', prefixCount: 2, prefixHash: prefixHash(conv.messages, 2),
        text: ADVICE, turn: 1, fastLabel: 'fast', runId, createdAt: Date.now(),
      },
      60_000,
    );
    upstream.status = 500;
    await send(body, user.id);
    expect(adviceRows()[0]?.detail.delivered).toBe(false);
    upstream.status = 200;
    await send(body, user.id);
    const [row] = adviceRows();
    expect(row?.id).toBe(runId);
    expect(row?.detail.delivered).toBe(true);
    expect(upstream.bodies.filter((sent) => sent.includes(ADVICE))).toHaveLength(2);
  });
});
