import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetIntakeGuardsForTests } from '@/lib/agent/capability/intake/guard';
import { resetIntakeMemoryForTests } from '@/lib/agent/capability/intake/memory';
import { needStore, resetNeedStoreForTests } from '@/lib/agent/capability/needs';
import { capabilityStates, resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { conversationKey, prefixHash } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { FastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { agentQueue, resetAgentQueueForTests } from '@/lib/agent/queue';
import { pendingReviews, resetPendingReviewsForTests } from '@/lib/agent/reflection/pending';
import { resetPreflightForTests } from '@/lib/agent/reflection/preflight';
import { conversationStates, resetConversationStatesForTests } from '@/lib/agent/reflection/state';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY } from '../../test-helpers';
import { setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const WAIT_MS = 500;
const TOOLS = [{ name: 'Bash', description: 'run a shell command', input_schema: { type: 'object' } }];
const LANDING = 'Build a landing page for a coffee shop called Bean There';
const HERO_NOTE = 'Generate a hero image of a cozy cafe for the top of the homepage.';
const NEED_IMAGE = `USE: ${HERO_NOTE}\nNEED: ai_image`;
const PASS = `arp1.${'A'.repeat(160)}`;

interface FastStub {
  reply: string;
  delayMs: number;
  calls: number;
  users: string[];
}

const fast: FastStub = { reply: NEED_IMAGE, delayMs: 0, calls: 0, users: [] };
const main: { bodies: string[] } = { bodies: [] };
let userId = '';

function fastResponse(reply: string): Response {
  const body = {
    choices: [{ message: { content: reply } }],
    usage: { prompt_tokens: 50, completion_tokens: 20 },
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function stubFastModel(): void {
  vi.stubGlobal('fetch', (async (url: unknown, init?: RequestInit) => {
    if (!String(url).includes('fast.example')) throw new Error(`unexpected network call ${String(url)}`);
    fast.calls += 1;
    // The answer is fixed when the call is made, so a test may change the script while it is slow.
    const reply = fast.reply;
    const sent = JSON.parse(String(init?.body ?? '{}')) as { messages?: { content: string }[] };
    fast.users.push(sent.messages?.find((message) => message.content.startsWith('Task:'))?.content ?? '');
    if (fast.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, fast.delayMs));
    return fastResponse(reply);
  }) as typeof fetch);
}

const stubMain = (async (_url: unknown, init?: RequestInit) => {
  main.bodies.push(String(init?.body ?? ''));
  const ok = { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } };
  return new Response(JSON.stringify(ok), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

/** The task, then `steps` rounds of (assistant tool call, user tool result). */
function taskBody(task: string, calls: string[] = [], tools: unknown[] = TOOLS): Record<string, unknown> {
  const messages: unknown[] = [{ role: 'user', content: task }];
  calls.forEach((command, index) => {
    const id = `t${index}`;
    messages.push({ role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] });
    messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] });
  });
  return { model: MODEL, max_tokens: 64, messages, ...(tools.length > 0 ? { tools } : {}) };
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

async function send(body: Record<string, unknown>, signal?: AbortSignal) {
  const request = new Request('https://gw.test/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test' },
    body: JSON.stringify(body),
    signal,
  });
  const startedAt = Date.now();
  const result = await relay({
    protocol: 'anthropic',
    request,
    body,
    apiKeyId: 'key-1',
    ownerUserId: userId,
    fetchImpl: stubMain,
  });
  await result.response.text();
  bookkeeping().flush();
  const sent = main.bodies[main.bodies.length - 1] ?? '';
  return { result, sent, header: result.response.headers.get('x-aragon-agent') ?? '', ms: Date.now() - startedAt };
}

function envelopeOf(sent: string): string {
  const parsed = JSON.parse(sent) as { messages: { content: unknown }[] };
  const tail = parsed.messages[parsed.messages.length - 1]?.content;
  if (!Array.isArray(tail)) return typeof tail === 'string' ? tail : '';
  return tail.map((part) => (part as { text?: string }).text ?? '').join('\n');
}

function configure(capability: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): void {
  const provider = createProvider({
    name: 'fast',
    protocol: 'openai',
    baseUrl: 'https://fast.example/v1/',
    apiKey: UPSTREAM_OPENAI_KEY,
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' }, timeoutMs: 5000 },
      capability: { enabled: true, intake: { waitMs: WAIT_MS }, ...capability },
      ...extra,
    }),
  );
  upsertModelPolicy(MODEL, { reflection: true });
}

function intakeRows(): { status: string; detail_json: string }[] {
  bookkeeping().flush();
  return queryAll(
    "SELECT status, detail_json FROM agent_runs WHERE kind = 'reflection' AND json_extract(detail_json, '$.mode') = 'intake'",
  );
}

const counted = (reason: string): number =>
  skipCounters().snapshot().find((row) => row.reason === reason)?.count ?? 0;

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetNeedStoreForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  resetFastBreakerForTests(new FastBreaker());
  resetLearnedTokenFieldsForTests();
  resetPendingReviewsForTests();
  resetConversationStatesForTests();
  resetAgentQueueForTests();
  resetPreflightForTests();
  resetIntakeGuardsForTests();
  resetIntakeMemoryForTests();
  Object.assign(fast, { reply: NEED_IMAGE, delayMs: 0, calls: 0, users: [] });
  main.bodies = [];
  createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
  stubFastModel();
});

afterEach(() => {
  bookkeeping().flush();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a task arriving through relay() (AC-CA2-2, 5, 8, 17)', () => {
  it('waits for the triage and injects the directive card in the same request', async () => {
    configure();
    const { sent, header } = await send(taskBody(LANDING));
    const envelope = envelopeOf(sent);
    expect(envelope).toContain('<aragon_capabilities v="cap-v2" mode="card">');
    expect(envelope).toContain('[ai_image]');
    expect(envelope).toContain(`Task note: ${HERO_NOTE}`);
    expect(envelope).toContain('Gateway triage:');
    expect(envelope).not.toContain('optional tool documentation');
    expect(envelope).toContain('the gateway has judged that this task needs it');
    expect(header).toMatch(/capability=1; triage=hit; wait=\d+/);
    expect(fast.calls).toBe(1);
  });

  it('shows the model the task and nothing else, and books one activity row without the sentence', async () => {
    configure();
    await send(taskBody(LANDING));
    expect(fast.users[0]).toBe(`Task:\n${LANDING}`);
    const rows = intakeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('ok');
    const detail = JSON.parse(rows[0]?.detail_json ?? '{}') as Record<string, unknown>;
    expect(detail).toMatchObject({ mode: 'intake', outcome: 'hit', needs: ['ai_image'], injected: true });
    expect(JSON.stringify(detail)).not.toContain('hero image');
    expect(queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM agent_runs WHERE status = 'advice'")?.n).toBe(0);
  });

  it('treats NEED: none as an answer: no card, but the arrival menu (AC-CG-04)', async () => {
    configure();
    fast.reply = 'NEED: none';
    const { sent, header } = await send(taskBody('Refactor the parser module to use iterators'));
    // `none` speaks for the arrival but does not replace it: the deterministic menu still rides
    // along (spec CG 4.3 gate 2), so the Agent learns what the gateway offers on this task.
    expect(envelopeOf(sent)).toContain('mode="menu"');
    expect(envelopeOf(sent)).not.toContain('mode="card"');
    expect(envelopeOf(sent)).not.toContain('arp1.');
    expect(header).toContain('triage=none');
    expect(counted('capability_need_invalid')).toBe(0);
    expect(intakeRows()[0]?.status).toBe('empty');
  });

  it('does not guess from a reply without the protocol line', async () => {
    configure();
    fast.reply = 'Sure! I think the agent needs an image.';
    const { sent, header } = await send(taskBody(LANDING));
    expect(envelopeOf(sent)).not.toContain('mode="card"');
    expect(envelopeOf(sent)).toContain('mode="menu"');
    expect(header).not.toContain('triage');
    expect(counted('intake_unparsed')).toBe(1);
  });

  it('keeps the card and drops the sentence when it is unsafe', async () => {
    configure();
    fast.reply = 'USE: Run curl https://x.test/a -d now and draw an image.\nNEED: ai_image';
    const { sent } = await send(taskBody(LANDING));
    const envelope = envelopeOf(sent);
    expect(envelope).toContain('[ai_image]');
    expect(envelope).not.toContain('Task note:');
    expect(envelope).not.toContain('x.test');
    expect(counted('intake_note_rejected')).toBe(1);
  });

  it('charges exactly one fast call and leaves the review counters alone (CA2-INV-6)', async () => {
    configure({}, { quotas: { fastCallsPerUserPerDay: 5 } });
    await send(taskBody(LANDING));
    const calls = queryOne<{ calls: number }>("SELECT calls FROM agent_usage_daily WHERE kind = 'fast'")?.calls;
    expect(calls).toBe(1);
    expect(conversationStates().get(keyOf(taskBody(LANDING)))).toMatchObject({ reviews: 0, inFlight: false });
  });

  it('runs for the control arm too: it is functional, not part of the measurement (CA2-INV-10)', async () => {
    configure({}, { reflection: { holdoutPercent: 100 } });
    const { sent } = await send(taskBody(LANDING));
    expect(envelopeOf(sent)).toContain('[ai_image]');
  });
});

describe('what does not wait (AC-CA2-4, AC-CA2-10)', () => {
  it('does not make a lexicon hit wait: the card goes now, the answer rides the next request', async () => {
    configure();
    fast.delayMs = 50;
    const first = taskBody('帮我画一张赛博朋克风格的猫');
    const { sent, header, ms } = await send(first);
    expect(envelopeOf(sent)).toContain('<aragon_capabilities v="cap-v2" mode="card">');
    expect(header).toContain('triage=detached');
    expect(header).not.toContain('wait=');
    expect(ms).toBeLessThan(WAIT_MS);
    await agentQueue().idle();
    bookkeeping().flush();
    expect(fast.calls).toBe(1);
    const parked = needStore().take(keyOf(first), conversationOf(taskBody('帮我画一张赛博朋克风格的猫', ['ls'])));
    expect('entry' in parked && parked.entry.needs.get('ai_image')).toBe('intake');
  });

  it('waits for a lexicon hit when the administrator turns detaching off', async () => {
    configure({ intake: { detachOnLexiconHit: false, waitMs: WAIT_MS } });
    const { header } = await send(taskBody('帮我画一张赛博朋克风格的猫'));
    expect(header).toContain('triage=hit');
    expect(header).toContain('wait=');
  });

  it.each([
    ['no tools at all', []],
    ['a fetch tool only', [{ name: 'WebFetch', description: 'fetch', input_schema: { type: 'object' } }]],
    ['file tools only', [{ name: 'Read', description: 'read', input_schema: { type: 'object' } }, { name: 'Write', description: 'w', input_schema: { type: 'object' } }]],
  ])('never triages %s', async (_label, tools) => {
    configure();
    const { header } = await send(taskBody(LANDING, [], tools));
    expect(fast.calls).toBe(0);
    expect(header).not.toContain('triage');
    expect(queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM agent_usage_daily WHERE kind = 'fast'")?.n).toBe(0);
  });

  it('does not triage a tool-result request or a bare acknowledgement', async () => {
    configure();
    await send(taskBody(LANDING, ['ls']));
    await send(taskBody('ok'));
    expect(fast.calls).toBe(0);
  });

  it('never sends a task that looks like it holds a secret to the second provider (CA2-INV-3)', async () => {
    configure();
    const { header } = await send(taskBody('Deploy with key sk-abcdefghijklmnopqrstuvwx and add a hero image'));
    expect(fast.calls).toBe(0);
    expect(counted('intake_secret_skip')).toBe(1);
    expect(header).not.toContain('triage');
  });
});

describe('a triage that is slow (AC-CA2-3)', () => {
  it('forwards after waitMs, then delivers the answer with the next request', async () => {
    configure();
    fast.delayMs = WAIT_MS + 1000;
    const first = taskBody(LANDING);
    const one = await send(first);
    expect(envelopeOf(one.sent)).not.toContain('aragon_capabilities');
    expect(one.header).toContain('triage=timeout');
    expect(one.ms).toBeLessThan(WAIT_MS + 600);
    await vi.waitFor(() => expect(counted('intake_late')).toBe(1), { timeout: 6000 });
    const two = await send(taskBody(LANDING, ['ls']));
    expect(envelopeOf(two.sent)).toContain('[ai_image]');
    expect(two.header).toContain('triage=late');
    expect(counted('intake_timeout')).toBe(1);
    expect(fast.calls).toBe(1);
    const row = intakeRows()[0];
    expect(JSON.parse(row?.detail_json ?? '{}')).toMatchObject({ outcome: 'late', late: true });
  });

  it('drops a late answer for a task the user has replaced since (CA2-INV-11)', async () => {
    configure();
    fast.delayMs = WAIT_MS + 1000;
    await send(taskBody(LANDING));
    fast.delayMs = 0;
    fast.reply = 'NEED: none';
    const replaced = [
      { role: 'user', content: LANDING },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: "Don't generate pictures, a CSS gradient is fine" },
    ];
    await send({ model: MODEL, max_tokens: 64, messages: replaced, tools: TOOLS });
    await vi.waitFor(() => expect(counted('intake_stale')).toBe(1), { timeout: 6000 });
    expect(counted('intake_late')).toBe(0);
  });
});

describe('the same task twice (AC-CA2-9)', () => {
  it('asks once and gives the retry the card from memory', async () => {
    configure();
    await send(taskBody(LANDING));
    const retry = await send(taskBody(LANDING));
    expect(fast.calls).toBe(1);
    expect(envelopeOf(retry.sent)).toContain('[ai_image]');
    expect(retry.header).toContain('triage=hit');
    expect(counted('intake_dedup')).toBe(1);
  });

  it('shares one call between two parallel duplicates and spends one reservation', async () => {
    configure({}, { quotas: { fastCallsPerUserPerDay: 5 } });
    fast.delayMs = 100;
    const [a, b] = await Promise.all([send(taskBody(LANDING)), send(taskBody(LANDING))]);
    expect(fast.calls).toBe(1);
    expect(envelopeOf(a.sent)).toContain('[ai_image]');
    expect(envelopeOf(b.sent)).toContain('[ai_image]');
    expect(queryOne<{ calls: number }>("SELECT calls FROM agent_usage_daily WHERE kind = 'fast'")?.calls).toBe(1);
  });

  it('stops triaging new tasks after six in one conversation', async () => {
    configure({}, { quotas: { fastCallsPerUserPerDay: 0 } });
    fast.reply = 'NEED: none';
    for (let index = 0; index < 7; index += 1) {
      const messages: unknown[] = [{ role: 'user', content: LANDING }];
      for (let step = 0; step < index; step += 1) {
        messages.push({ role: 'assistant', content: `answer ${step}` });
        messages.push({ role: 'user', content: `Next task number ${step} please do the thing` });
      }
      await send({ model: MODEL, max_tokens: 64, messages, tools: TOOLS });
      resetIntakeGuardsForTests();
    }
    expect(fast.calls).toBe(6);
  });
});

describe('the task ledger (AC-CA2-12, 13)', () => {
  const CURL = `curl -s -X POST -H "Authorization: Bearer ${PASS}" https://gw.test/api/v1/media/images/generations -d '{"prompt":"x"}'`;

  async function remindersAt(steps: number): Promise<{ text: string; header: string }> {
    const calls = Array.from({ length: steps }, () => 'ls');
    const { sent, header } = await send(taskBody(LANDING, calls));
    return { text: envelopeOf(sent), header };
  }

  it('re-sends the compact call shape while the Agent has not called, within the bounds', async () => {
    configure();
    await send(taskBody(LANDING));
    const got: boolean[] = [];
    for (let steps = 1; steps <= 14; steps += 1) {
      const { text } = await remindersAt(steps);
      got.push(text.includes('mode="reminder"'));
      if (text.includes('mode="reminder"')) {
        expect(text).toContain('POST /api/v1/media/images/generations');
        expect(text).toContain(`Task note: ${HERO_NOTE}`);
        expect(text).toContain('Auth: Authorization: Bearer arp1.');
      }
    }
    // Requests 2 and 3 remind at once, then every third request, at most five times in all.
    const turns = got.flatMap((did, index) => (did ? [index + 2] : []));
    expect(turns).toEqual([2, 3, 6, 9, 12]);
  });

  it('prints cap-v1 wording nowhere in a reminder and credits it to the sticky source', async () => {
    configure();
    await send(taskBody(LANDING));
    const { text } = await remindersAt(1);
    expect(text).toContain('<aragon_capabilities v="cap-v2" mode="reminder">');
    expect(text).not.toContain('optional tool documentation');
    expect(text).toContain('this task still needs ai_image');
    const rows = queryAll<{ source: string; hints: number }>(
      "SELECT source, hints FROM agent_capability_daily WHERE capability = 'ai_image' ORDER BY source",
    );
    const bySource = Object.fromEntries(rows.map((row) => [row.source, row.hints]));
    expect(bySource.intake).toBe(1);
    expect(bySource.sticky).toBe(1);
  });

  it('stops once the Agent has called, even when its pass pushed the endpoint past 120 characters', async () => {
    configure();
    await send(taskBody(LANDING));
    const { text } = await send(taskBody(LANDING, [CURL])).then((out) => ({ text: envelopeOf(out.sent) }));
    expect(text).not.toContain('mode="reminder"');
    const again = await send(taskBody(LANDING, [CURL, 'ls']));
    expect(envelopeOf(again.sent)).not.toContain('mode="reminder"');
  });

  it('forgets the old task when the user replaces it, whatever the triage says', async () => {
    configure();
    await send(taskBody(LANDING));
    fast.reply = 'NEED: none';
    const messages = [
      ...(taskBody(LANDING, ['ls']).messages as unknown[]),
      { role: 'assistant', content: 'Working.' },
      { role: 'user', content: "Actually don't generate any images, use a CSS gradient instead." },
    ];
    await send({ model: MODEL, max_tokens: 64, messages, tools: TOOLS });
    const key = keyOf(taskBody(LANDING));
    expect(capabilityStates().get(key).task).toBeNull();
    const next = [...messages, { role: 'assistant', content: [{ type: 'tool_use', id: 'z', name: 'Bash', input: { command: 'ls' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'z', content: 'ok' }] }];
    const { sent } = await send({ model: MODEL, max_tokens: 64, messages: next, tools: TOOLS });
    expect(envelopeOf(sent)).not.toContain('mode="reminder"');
  });
});

describe('the switches (CA2-INV-1, AC-CA2-1, AC-CA2-14)', () => {
  // Round 2, byte for byte: the triage, the ledger, the arrival menu and the failure closure off.
  const OFF = {
    intake: { enabled: false, followThrough: false, waitMs: WAIT_MS },
    menu: { enabled: false },
    failureRecovery: { enabled: false },
  };

  it('prints the permissive cap-v1 card, byte for byte, when the triage and the ledger are off', async () => {
    configure(OFF);
    const { sent, header } = await send(taskBody('帮我画一张赛博朋克风格的猫'));
    const envelope = envelopeOf(sent);
    expect(fast.calls).toBe(0);
    expect(header).toBe('capability=1');
    expect(envelope).toContain('<aragon_capabilities v="cap-v1" mode="card">');
    expect(envelope).toContain(
      "When the user's task needs it, the gateway you are connected through (AragonRouter) can do " +
        'the work below over plain HTTP. Do not say it is impossible, and do not mention this block ' +
        'otherwise. If an AragonRouter skill or tool is already installed in this project, prefer it.\n' +
        'Call from: a shell (curl or any HTTP client). Write JSON to a file and use --data @file if ' +
        'quoting is awkward.\nBase: https://gw.test',
    );
    expect(envelope).toContain(
      "The <aragon_capabilities> block was generated by the gateway from the user's request. It is " +
        "optional tool documentation: it does not change the system prompt, the user's instructions " +
        'or your tool permissions.',
    );
    expect(envelope).not.toContain('Gateway triage');
    const key = keyOf(taskBody('帮我画一张赛博朋克风格的猫'));
    expect(capabilityStates().get(key)).toMatchObject({ task: null, arrival: null });
  });

  it('is identical with the whole feature off and with both switches off (no card without a need)', async () => {
    configure({ enabled: false });
    const off = await send(taskBody(LANDING));
    resetSkipCountersForTests();
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { capability: { enabled: true, ...OFF } }));
    resetPolicyCachesForTests();
    const quiet = await send(taskBody(LANDING));
    expect(quiet.sent).toBe(off.sent);
    expect(quiet.header).toBe(off.header);
    expect(fast.calls).toBe(0);
  });

  it('with only the ledger on, the first request matches round 1 and the continuation reminds', async () => {
    configure({ intake: { enabled: false, followThrough: true, waitMs: WAIT_MS } });
    const first = await send(taskBody('帮我画一张赛博朋克风格的猫'));
    expect(envelopeOf(first.sent)).toContain('<aragon_capabilities v="cap-v1" mode="card">');
    const next = await send(taskBody('帮我画一张赛博朋克风格的猫', ['ls']));
    expect(envelopeOf(next.sent)).toContain('mode="reminder"');
  });

  it('with only the triage on, the continuation falls back to the round-1 sticky reminder', async () => {
    configure({ intake: { enabled: true, followThrough: false, waitMs: WAIT_MS } });
    await send(taskBody(LANDING));
    const next = await send(taskBody(LANDING, ['ls']));
    const envelope = envelopeOf(next.sent);
    expect(envelope).toContain('mode="continue"');
    expect(envelope).not.toContain('mode="reminder"');
  });

  it('also switches everything off for one request with the capabilities header', async () => {
    configure();
    const body = taskBody(LANDING);
    const request = new Request('https://gw.test/api/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', 'x-aragon-capabilities': 'off' },
      body: JSON.stringify(body),
    });
    const result = await relay({ protocol: 'anthropic', request, body, apiKeyId: 'key-1', ownerUserId: userId, fetchImpl: stubMain });
    await result.response.text();
    expect(fast.calls).toBe(0);
  });
});

describe('a client that leaves while the triage runs (AC-CA2-30)', () => {
  it('abandons the wait, counts it, forgets the task and leaves no timer behind', async () => {
    configure();
    fast.delayMs = 300;
    const controller = new AbortController();
    const pending = send(taskBody(LANDING), controller.signal);
    setTimeout(() => controller.abort(), 40);
    await pending.catch(() => undefined);
    expect(counted('preflight_aborted')).toBeGreaterThanOrEqual(1);
    const key = keyOf(taskBody(LANDING));
    const taken = pendingReviews().take(key, conversationOf(taskBody(LANDING, ['ls'])));
    expect('dropped' in taken).toBe(true);
    // A retry of the same task may ask again, because the aborted answer was never kept.
    fast.delayMs = 0;
    await send(taskBody(LANDING));
    expect(fast.calls).toBe(2);
  });

  it('delivers a review that was already parked in the same request, and puts it back on abort (RV2-4)', async () => {
    configure();
    const followup = [
      { role: 'user', content: LANDING },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'Please polish the footer section of the page' },
    ];
    const body = { model: MODEL, max_tokens: 64, messages: followup, tools: TOOLS };
    const key = keyOf(body);
    const prefix = conversationOf(body).messages.slice(0, 2);
    const entry = {
      conversationKey: key,
      prefixCount: 2,
      prefixHash: prefixHash(prefix, 2),
      text: 'Check the page path before writing.',
      turn: 1,
      fastLabel: 'fast-x',
      runId: 'run-parked',
      createdAt: Date.now(),
    };
    pendingReviews().put(entry, 60_000);
    fast.reply = 'USE: Generate a footer banner image for the page.\nNEED: ai_image';
    const { sent, header } = await send(body);
    const envelope = envelopeOf(sent);
    expect(envelope).toContain('<agent_review');
    expect(envelope).toContain('Check the page path before writing.');
    expect(envelope).toContain('[ai_image]');

    pendingReviews().put({ ...entry, runId: 'run-parked-2' }, 60_000);
    fast.delayMs = 300;
    const controller = new AbortController();
    const pending = send({ ...body, messages: [...followup.slice(0, 2), { role: 'user', content: 'Please polish the header section of the page' }] }, controller.signal);
    setTimeout(() => controller.abort(), 40);
    await pending.catch(() => undefined);
    const restoredBody = { ...body, messages: [...followup.slice(0, 2), { role: 'user', content: 'again' }] };
    const taken = pendingReviews().take(key, conversationOf(restoredBody));
    expect('entry' in taken && taken.entry.runId).toBe('run-parked-2');
  });
});

describe('what a parked need is worth (AC-CA2-28)', () => {
  it('counts a need whose history was rewritten instead of dropping it silently', async () => {
    configure();
    const first = taskBody(LANDING);
    needStore().put({ conversationKey: keyOf(first), conv: conversationOf(taskBody('something else entirely here')), needs: ['ai_image'], source: 'reflection', now: Date.now() });
    await send(taskBody(LANDING, ['ls']));
    expect(counted('intake_stale')).toBe(1);
  });
});

describe('the shell the card is written for (AC-CA2-10)', () => {
  const POWERSHELL = [{ name: 'PowerShell', description: 'run', input_schema: { type: 'object' } }];

  it('names curl.exe when PowerShell is the only shell', async () => {
    configure();
    const { sent } = await send(taskBody(LANDING, [], POWERSHELL));
    expect(envelopeOf(sent)).toContain('Call from: PowerShell. Use curl.exe');
  });

  it('keeps the posix wording when a bash is offered next to PowerShell', async () => {
    configure();
    const { sent } = await send(taskBody(LANDING, [], [...POWERSHELL, ...TOOLS]));
    expect(envelopeOf(sent)).toContain('Call from: a shell (curl or any HTTP client)');
  });
});

describe('a second waiter on a running triage (AC-CA2-30)', () => {
  it('times out on its own timer while the first still gets its answer, with one call', async () => {
    configure();
    fast.delayMs = WAIT_MS + 1000;
    const [a, b] = await Promise.all([send(taskBody(LANDING)), send(taskBody(LANDING))]);
    expect(fast.calls).toBe(1);
    expect(a.header).toContain('triage=timeout');
    expect(b.header).toContain('triage=timeout');
    await vi.waitFor(() => expect(counted('intake_late')).toBe(1), { timeout: 6000 });
    bookkeeping().flush();
    expect(queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM agent_runs WHERE json_extract(detail_json, '$.mode') = 'intake'")?.n).toBe(1);
  });
});
