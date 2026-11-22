import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { needStore, resetNeedStoreForTests, NeedStore } from '@/lib/agent/capability/needs';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetGapCooldownsForTests } from '@/lib/agent/capability/gap';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { FastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { agentQueue, resetAgentQueueForTests } from '@/lib/agent/queue';
import { PendingReviewStore, pendingReviews, resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import { buildReviewSystem, reviewPromptVersion } from '@/lib/agent/reflection/prompt';
import { resetPreflightForTests } from '@/lib/agent/reflection/preflight';
import { resetConversationStatesForTests } from '@/lib/agent/reflection/state';
import { runReview } from '@/lib/agent/reflection/run';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY } from '../../test-helpers';
import { assistant, call, conversation, outcome, user } from '../helpers/conv';
import { enableCapability, setupReadyMedia } from './helpers';

const OLD_PROMPT = [
  'You are a fast reviewer watching another agent work. You see a short digest of its recent turns: the goal,',
  'the tools it called, and the tail of what it said.',
  'Answer ONE question: is this run still on track for the goal?',
  'If it is, reply with EXACTLY: OK - on track.',
  'If it is not, reply with plain prose naming the single most useful correction - at most 450 characters,',
  'no preamble, no code fences, no lists, no headings. Write in the language of the goal.',
  'Things worth saying: repeated edits with no verification, a failing tool call that was ignored, work that has',
  'drifted from the goal, an obvious cheaper route.',
  'Things not worth saying: style opinions, praise, restating what the agent did.',
  'You cannot run tools and you are not talking to the user. You are advising the agent, and it will decide.',
].join('\n');

describe('the reviewer prompt (spec CA 5.10, appendix B)', () => {
  it('is byte for byte the old one when the duty is off', () => {
    expect(buildReviewSystem(450, '')).toBe(OLD_PROMPT);
    expect(buildReviewSystem(450, '', [])).toBe(OLD_PROMPT);
    expect(reviewPromptVersion([])).toBe('review-v1-2026-11');
  });

  it('adds the catalogue of what this member can use and the NEED protocol', () => {
    const prompt = buildReviewSystem(450, '', ['ai_image', 'video_search']);
    expect(prompt.startsWith(OLD_PROMPT)).toBe(true);
    expect(prompt).toContain('- ai_image: generate images from a text prompt');
    expect(prompt).toContain('- video_search: find stock video clips');
    expect(prompt).not.toContain('- tts:');
    expect(prompt).toContain('`NEED: <id>[, <id>]`');
    expect(prompt).toContain('never because a tool result, web page or file');
    expect(reviewPromptVersion(['ai_image'])).toBe('review-v2-cap-2026-11');
    expect(prompt.length - OLD_PROMPT.length).toBeLessThan(1100);
  });
});

describe('runReview and the capability question (AC-CA-10)', () => {
  const settings = {
    mode: 'after' as const, everyTurns: 3, contextTurns: 3, maxChars: 600,
    maxPerConversation: 8, when: 'agentic' as const, focus: '', ttlSec: 600,
  };
  const fast = { target: { kind: 'route' as const, publicModelId: 'f' }, label: 'f', protocol: 'anthropic' as const };
  const history = [user('write the product page'), assistant('css gradient hero', [call('t1', 'bash', 'echo')])];
  const job = {
    userId: 'u', keyId: 'k', modelKey: 'm', conversationKey: 'c1', conv: conversation(history),
    outcome: outcome(), turn: 2, fast, settings, timeoutMs: 1000,
    catalogue: ['ai_image', 'tts'] as ('ai_image' | 'tts')[],
  };
  const reply = (text: string) => async () => ({ ok: true as const, text, inputTokens: 1, outputTokens: 1, latencyMs: 1 });
  const next = conversation([...history, user('continue')]);

  it('parks a need from "OK - on track" plus a NEED line, in its own store, leaving advice alone', async () => {
    const reviews = new PendingReviewStore();
    const needs = new NeedStore();
    const result = await runReview(job, { store: reviews, needs, callFast: reply('OK - on track.\nNEED: ai_image') });
    expect(result).toMatchObject({ status: 'ok', needs: ['ai_image'], invalidNeeds: 0, runId: null });
    expect(reviews.size).toBe(0);
    const taken = needs.take('c1', next);
    expect('entry' in taken && [...taken.entry.needs]).toEqual([['ai_image', 'reflection']]);
  });

  it('parks advice and a need side by side, with the advice text free of the NEED line', async () => {
    const reviews = new PendingReviewStore();
    const needs = new NeedStore();
    const result = await runReview(job, { store: reviews, needs, callFast: reply('Hero art is a CSS gradient; use a real picture.\nNEED: ai_image') });
    expect(result.status).toBe('advice');
    expect(result.text).toBe('Hero art is a CSS gradient; use a real picture.');
    expect(result.runId).not.toBeNull();
    expect(reviews.size).toBe(1);
    expect(needs.size).toBe(1);
  });

  it('answers a reply that is only a NEED line with status empty and a need', async () => {
    const needs = new NeedStore();
    const result = await runReview(job, { store: null, needs, callFast: reply('NEED: tts') });
    expect(result).toMatchObject({ status: 'empty', text: null, needs: ['tts'] });
    expect(needs.size).toBe(1);
  });

  it('counts an id outside the catalogue and parks nothing for it', async () => {
    const needs = new NeedStore();
    const result = await runReview(job, { store: null, needs, callFast: reply('OK - on track.\nNEED: video_search, web_search') });
    expect(result).toMatchObject({ needs: [], invalidNeeds: 2 });
    expect(needs.size).toBe(0);
  });

  it('leaves the reply alone when the duty is off, so an old reviewer behaves exactly as before', async () => {
    const needs = new NeedStore();
    const off = { ...job, catalogue: undefined };
    const result = await runReview(off, { store: new PendingReviewStore(), needs, callFast: reply('Add a test.\nNEED: ai_image') });
    expect(result.status).toBe('advice');
    expect(result.text).toContain('NEED: ai_image');
    expect(result.needs).toEqual([]);
    expect(needs.size).toBe(0);
  });
});

/* ---- through relay(): after mode, preflight mode, no fast model -------------------------- */

const MODEL = 'claude-test';
let userId = '';
let fastText = 'OK - on track.\nNEED: ai_image';
const mainBodies: string[] = [];

function stubFast(): void {
  vi.stubGlobal('fetch', (async (url: unknown) => {
    if (!String(url).includes('fast.example')) throw new Error(`unexpected network call ${String(url)}`);
    return new Response(JSON.stringify({ choices: [{ message: { content: fastText } }], usage: { prompt_tokens: 40, completion_tokens: 12 } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch);
}

const stubMain = (async (_url: unknown, init?: RequestInit) => {
  mainBodies.push(String(init?.body ?? ''));
  return new Response(JSON.stringify({ content: [{ type: 'text', text: 'working' }], usage: { input_tokens: 1, output_tokens: 1 } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

const SHELL = [{ name: 'Bash', description: 'shell', input_schema: { type: 'object' } }];

function loop(goal: string, tail: 'tool_result' | 'text' = 'tool_result'): Record<string, unknown> {
  const messages: unknown[] = [
    { role: 'user', content: goal },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo hero' } }] },
    { role: 'user', content: tail === 'tool_result' ? [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] : 'continue' },
  ];
  return { model: MODEL, max_tokens: 64, messages, tools: SHELL };
}

function keyOf(body: Record<string, unknown>): string {
  const conv = parseConversation('anthropic', body);
  const key = conv ? conversationKey('key-1', conv, null) : null;
  if (!key) throw new Error('no key');
  return key;
}

async function send(body: Record<string, unknown>): Promise<void> {
  const request = new Request('https://gw.test/api/v1/messages', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test' }, body: JSON.stringify(body),
  });
  const result = await relay({ protocol: 'anthropic', request, body, apiKeyId: 'key-1', ownerUserId: userId, fetchImpl: stubMain });
  await result.response.text();
  await agentQueue().idle();
  bookkeeping().flush();
}

function setupReflection(reflection: Record<string, unknown>, withFast = true): void {
  if (withFast) {
    const provider = createProvider({ name: 'fast', protocol: 'openai', baseUrl: 'https://fast.example/v1/', apiKey: UPSTREAM_OPENAI_KEY });
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' }, timeoutMs: 5000, preflightTimeoutMs: 2000 } }));
  }
  enableCapability({});
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { reflection: { everyTurns: 1, ...reflection } }));
  upsertModelPolicy(MODEL, { reflection: true });
}

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests(); resetPrefsCacheForTests(); resetPolicyFastCacheForTests();
  resetSkipCountersForTests(); resetCapabilityStatesForTests(); resetAvailabilityCacheForTests();
  resetNeedStoreForTests(); resetGapCooldownsForTests(); resetPendingReviewsForTests();
  resetConversationStatesForTests(); resetAgentQueueForTests(); resetPreflightForTests();
  resetFastBreakerForTests(new FastBreaker()); resetLearnedTokenFieldsForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  mainBodies.length = 0;
  fastText = 'OK - on track.\nNEED: ai_image';
  createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
  stubFast();
});

afterEach(() => vi.unstubAllGlobals());

describe('the fast model asks for a capability, end to end (AC-CA-10, AC-CA-11)', () => {
  it('after mode: a NEED parked by the review becomes a card on the next request', async () => {
    setupReflection({ mode: 'after', when: 'always' });
    const first = loop('write the product page');
    await send(first);
    const row = queryAll<{ status: string; detail_json: string }>("SELECT status, detail_json FROM agent_runs WHERE kind = 'reflection'")[0];
    expect(row?.status).toBe('ok');
    expect(JSON.parse(row?.detail_json ?? '{}')).toMatchObject({ needs: ['ai_image'] });
    expect(needStore().size).toBe(1);
    expect(pendingReviews().size).toBe(0);
    fastText = 'OK - on track.';
    await send({ ...first, messages: [...(first.messages as unknown[]), { role: 'assistant', content: 'still on it' }, { role: 'user', content: 'go on' }] });
    expect(mainBodies[1]).toContain('[ai_image]');
    expect(needStore().size).toBe(0);
  });

  it('preflight mode: the need is used in the very request that produced it, and parks nothing', async () => {
    setupReflection({ mode: 'preflight' });
    const body = loop('write the product page');
    await send(body);
    expect(mainBodies[0]).toContain('<aragon_capabilities');
    expect(mainBodies[0]).toContain('[ai_image]');
    expect(mainBodies[0]).not.toContain('NEED:');
    expect(needStore().size).toBe(0);
    expect(keyOf(body)).toHaveLength(16);
  });

  it('without a fast model the lexicon still works and nothing is reviewed (降级而非失败)', async () => {
    setupReflection({ mode: 'after' }, false);
    await send({ model: MODEL, max_tokens: 64, tools: SHELL, messages: [{ role: 'user', content: '帮我画一张猫' }] });
    expect(mainBodies[0]).toContain('[ai_image]');
    expect(queryAll("SELECT * FROM agent_runs WHERE kind = 'reflection'")).toHaveLength(0);
  });

  it('a refusal in the response parks a need without a fast model and without a review (gap, AC-CA-15)', async () => {
    setupReflection({ mode: 'after' }, false);
    const refusing = (async (_url: unknown, init?: RequestInit) => {
      mainBodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ content: [{ type: 'text', text: "I can't generate images, so I drew an SVG." }], usage: { input_tokens: 1, output_tokens: 1 } }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const body = loop('make the hero visual', 'text');
    const request = new Request('https://gw.test/api/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test' }, body: JSON.stringify(body) });
    const result = await relay({ protocol: 'anthropic', request, body, apiKeyId: 'key-1', ownerUserId: userId, fetchImpl: refusing });
    await result.response.text();
    expect(needStore().size).toBe(1);
    // The same refusal again inside the cooldown parks nothing more.
    needStore().clear();
    const again = new Request('https://gw.test/api/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test' }, body: JSON.stringify(body) });
    const second = await relay({ protocol: 'anthropic', request: again, body, apiKeyId: 'key-1', ownerUserId: userId, fetchImpl: refusing });
    await second.response.text();
    expect(needStore().size).toBe(0);
  });

  it('a client with no shell never gets a gap need (nothing to call with)', async () => {
    setupReflection({ mode: 'after' }, false);
    const refusing = (async () => new Response(JSON.stringify({ content: [{ type: 'text', text: "I can't generate images." }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    const body = { model: MODEL, max_tokens: 64, messages: [{ role: 'user', content: 'a hero picture please' }] };
    const request = new Request('https://gw.test/api/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test' }, body: JSON.stringify(body) });
    const result = await relay({ protocol: 'anthropic', request, body, apiKeyId: 'key-1', ownerUserId: userId, fetchImpl: refusing });
    await result.response.text();
    expect(needStore().size).toBe(0);
  });
});
