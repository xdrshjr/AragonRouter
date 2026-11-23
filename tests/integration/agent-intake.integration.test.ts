import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { findActiveApiKeyRecord } from '@/lib/apikeys';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { resetIntakeGuardsForTests } from '@/lib/agent/capability/intake/guard';
import { resetIntakeMemoryForTests } from '@/lib/agent/capability/intake/memory';
import { resetNeedStoreForTests } from '@/lib/agent/capability/needs';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { FastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetAgentQueueForTests } from '@/lib/agent/queue';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { createMember, provisionUpstream, send, useMediaWorld, type Member } from './media-harness';

/**
 * AC-CA2-21: a Claude-Code-shaped session through `relay()` over real loopback sockets. The
 * "LLM" is a local HTTP server that keeps every body it receives, and so is the fast model.
 * What it proves is the chain the round hangs on: the task reaches the main model together with
 * the directive card, the card is re-sent while nothing was called, it stops once a real curl
 * (pass before the URL) is in the history, and the pass works for the media route only.
 */

const world = useMediaWorld({ stub: { echoCredentials: true } });
const MODEL = 'claude-it';
const TASK = '做一个咖啡店官网首页，要有主视觉';
const TOOLS = [
  { name: 'Bash', description: 'run a shell command', input_schema: { type: 'object' } },
  { name: 'Read', description: 'read a file', input_schema: { type: 'object' } },
  { name: 'Write', description: 'write a file', input_schema: { type: 'object' } },
];
const FAST_REPLY = 'USE: 为咖啡店首页生成一张温暖的主视觉图。\nNEED: ai_image';

interface Seen {
  path: string;
  body: string;
}

const seen: Seen[] = [];
let server: Server;
let origin = '';
let maria: Member;
let keyId = '';

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const path = request.url ?? '';
      seen.push({ path, body });
      const isFast = path.endsWith('/chat/completions');
      const payload = isFast
        ? { choices: [{ message: { content: FAST_REPLY } }], usage: { prompt_tokens: 40, completion_tokens: 20 } }
        : { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(payload));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  seen.length = 0;
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetNeedStoreForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  resetFastBreakerForTests(new FastBreaker());
  resetAgentQueueForTests();
  resetIntakeGuardsForTests();
  resetIntakeMemoryForTests();
  await provisionUpstream(world, 'image');
  maria = await createMember('maria');
  const record = findActiveApiKeyRecord(maria.keyValue);
  if (!record) throw new Error('the member key is not active');
  keyId = record.id;
  createProvider({ name: 'main', protocol: 'anthropic', baseUrl: `${origin}/`, apiKey: 'sk-ant-it-upstream-secret' });
  const fast = createProvider({ name: 'fast', protocol: 'openai', baseUrl: `${origin}/`, apiKey: 'sk-oai-it-upstream-secret' });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: { target: { kind: 'provider', providerId: fast.id, modelId: 'fast-it' }, timeoutMs: 5000 },
      capability: { enabled: true, publicOrigin: 'https://router.example.com', intake: { waitMs: 3000 } },
    }),
  );
  upsertModelPolicy(MODEL, { reflection: true });
});

function conversation(calls: string[]): Record<string, unknown> {
  const messages: unknown[] = [{ role: 'user', content: TASK }];
  calls.forEach((command, index) => {
    messages.push({ role: 'assistant', content: [{ type: 'tool_use', id: `t${index}`, name: 'Bash', input: { command } }] });
    messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${index}`, content: 'ok' }] });
  });
  return { model: MODEL, max_tokens: 64, system: 'You are a coding agent.', tools: TOOLS, messages };
}

async function ask(calls: string[]): Promise<string> {
  const body = conversation(calls);
  const request = new Request('https://router.example.com/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': maria.keyValue },
    body: JSON.stringify(body),
  });
  const result = await relay({ protocol: 'anthropic', request, body, apiKeyId: keyId, ownerUserId: maria.id });
  await result.response.text();
  bookkeeping().flush();
  const main = seen.filter((entry) => entry.path.endsWith('/v1/messages'));
  const last = main[main.length - 1];
  if (!last) throw new Error('the main model was not called');
  const parsed = JSON.parse(last.body) as { messages: { content: unknown }[] };
  const tail = parsed.messages[parsed.messages.length - 1]?.content;
  return Array.isArray(tail) ? tail.map((part) => (part as { text?: string }).text ?? '').join('\n') : String(tail);
}

const passIn = (envelope: string): string => /Bearer (arp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(envelope)?.[1] ?? '';

describe('a Claude Code session through relay() over real sockets (AC-CA2-21)', () => {
  it('sends the directive card with the task note, re-sends it until the Agent calls, then stops', async () => {
    const first = await ask([]);
    expect(first).toContain('<aragon_capabilities v="cap-v2" mode="card">');
    expect(first).toContain('Task note: 为咖啡店首页生成一张温暖的主视觉图。');
    expect(first).toContain('POST /api/v1/media/images/generations');
    expect(first).toContain('Base: https://router.example.com');
    expect(seen.filter((entry) => entry.path.endsWith('/chat/completions'))).toHaveLength(1);

    const second = await ask(['ls']);
    expect(second).toContain('mode="reminder"');
    expect(second).toContain('POST /api/v1/media/images/generations');

    const pass = passIn(first);
    expect(pass.length).toBeGreaterThan(150);
    const curl = `curl -s -X POST -H "Authorization: Bearer ${pass}" https://router.example.com/api/v1/media/images/generations -d '{"prompt":"cafe"}'`;
    const third = await ask(['ls', curl]);
    expect(third).not.toContain('mode="reminder"');
  });

  it('gives a pass that works for the media route and is refused by the LLM relay', async () => {
    const first = await ask([]);
    const pass = passIn(first);
    const as = { headers: { authorization: `Bearer ${pass}` } };
    const made = await send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
      as,
      body: { prompt: 'a cozy cafe', count: 1 },
    });
    expect(made.status, made.text).toBe(200);
    const relayed = await send(messagesRoute.POST, 'POST', '/api/v1/messages', {
      as,
      body: { model: MODEL, max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(relayed.status).toBe(401);
  });

  it('never sends the fast model anything but the user task', async () => {
    await ask([]);
    const fastBody = seen.find((entry) => entry.path.endsWith('/chat/completions'))?.body ?? '';
    expect(fastBody).toContain(TASK);
    expect(fastBody).not.toContain('You are a coding agent.');
    expect(fastBody).not.toContain('arp1.');
  });
});
