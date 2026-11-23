import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { bookkeeping, resetBookkeepingForTests, BookkeepingBuffer } from '@/lib/agent/bookkeeping';
import { needStore, resetNeedStoreForTests } from '@/lib/agent/capability/needs';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { isHeldOut } from '@/lib/agent/effect/holdout';
import { createMemory } from '@/lib/agent/memory/repository';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY } from '../../test-helpers';
import { enableCapability, setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const BASH = [{ name: 'Bash', description: 'run a shell command', input_schema: { type: 'object' } }];

let userId = '';

function stubUpstream(seen: string[], status = 200): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    seen.push(String(init?.body ?? ''));
    return new Response(
      JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }),
      { status, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
}

function body(messages: unknown[], tools: unknown[] = BASH): Record<string, unknown> {
  return { model: MODEL, max_tokens: 64, messages, ...(tools.length > 0 ? { tools } : {}) };
}

async function send(payload: Record<string, unknown>, headers: Record<string, string> = {}, status = 200) {
  const seen: string[] = [];
  const request = new Request('https://gw.test/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', host: 'gw.test', ...headers },
    body: JSON.stringify(payload),
  });
  const result = await relay({
    protocol: 'anthropic',
    request,
    body: payload,
    apiKeyId: 'key-1',
    ownerUserId: userId,
    fetchImpl: stubUpstream(seen, status),
  });
  await result.response.text();
  bookkeeping().flush();
  return { seen: seen[0] ?? '', result };
}

function keyOf(payload: Record<string, unknown>): string {
  const conv = parseConversation('anthropic', payload);
  if (!conv) throw new Error('no conversation');
  const key = conversationKey('key-1', conv, null);
  if (!key) throw new Error('no key');
  return key;
}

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
  createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
});

describe('capability awareness through relay() (AC-CA-1, AC-CA-8)', () => {
  it('forwards the request byte for byte while the master switch is off (CA-INV-1)', async () => {
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true, defaults: { reflection: true } }));
    const payload = body([{ role: 'user', content: '画一张猫的海报' }]);
    const { seen, result } = await send(payload);
    expect(seen).toBe(JSON.stringify(payload));
    expect(result.response.headers.get('x-aragon-agent')).toBeNull();
    expect(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM agent_runs')?.n).toBe(0);
  });

  it('injects a card with a working pass on the first turn, and reports counts only', async () => {
    enableCapability();
    const payload = body([{ role: 'user', content: '帮我画一张赛博朋克风格的猫，保存到 assets/' }]);
    const { seen, result } = await send(payload);
    const sent = JSON.parse(seen) as { messages: { content: { text: string }[] }[] };
    const envelope = sent.messages[0]?.content[1]?.text ?? '';
    expect(envelope).toContain('<aragon_agent v="v1-2026-11+cap">');
    expect(envelope).toContain('<aragon_capabilities v="cap-v2" mode="card">');
    expect(envelope).toContain('Gateway triage:');
    expect(envelope).not.toContain('optional tool documentation');
    expect(envelope).toContain('Authorization: Bearer arp1.');
    expect(envelope).toContain('POST /api/v1/media/images/generations');
    expect(result.response.headers.get('x-aragon-agent')).toBe('capability=1');
    expect(queryOne<{ a: string }>('SELECT agent_applied AS a FROM request_logs')?.a).toBe('c1');
    expect(payload.messages).toEqual([{ role: 'user', content: '帮我画一张赛博朋克风格的猫，保存到 assets/' }]);
  });

  it('never writes a pass or a card text anywhere it persists (AC-CA-16, CA-INV-5)', async () => {
    enableCapability();
    await send(body([{ role: 'user', content: 'draw a poster for the launch' }]));
    const tables = ['agent_runs', 'request_logs', 'agent_capability_daily', 'agent_memories', 'agent_genes'];
    for (const table of tables) {
      const dump = JSON.stringify(queryAll(`SELECT * FROM ${table}`));
      expect(dump).not.toContain('arp1.');
      expect(dump).not.toContain('AragonRouter');
    }
    const detail = queryOne<{ d: string }>("SELECT detail_json AS d FROM agent_runs WHERE kind = 'inject'")?.d ?? '';
    expect(JSON.parse(detail).capability).toMatchObject({ ids: ['ai_image'], sources: ['lexicon'], mode: 'card' });
    const daily = queryAll<{ capability: string; source: string; hints: number }>('SELECT * FROM agent_capability_daily');
    expect(daily).toEqual([expect.objectContaining({ capability: 'ai_image', source: 'lexicon', hints: 1 })]);
  });

  it('counts a wanted-but-unusable capability as unmet and sends nothing', async () => {
    enableCapability();
    const { seen } = await send(body([{ role: 'user', content: '帮我生成一段5秒的海浪视频' }]));
    expect(seen).not.toContain('aragon_capabilities');
    const daily = queryAll<{ capability: string; unmet: number; hints: number }>('SELECT * FROM agent_capability_daily');
    expect(daily).toEqual([expect.objectContaining({ capability: 'ai_video', unmet: 1, hints: 0 })]);
  });

  it('x-aragon-capabilities: off removes only the card; memory still rides along (AC-CA-18)', async () => {
    enableCapability();
    upsertModelPolicy(MODEL, { memory: true });
    createMemory(userId, { title: 'pm', body: 'The user uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const payload = body([{ role: 'user', content: '帮我画一张猫' }]);
    const off = await send(payload, { 'x-aragon-capabilities': 'off' });
    expect(off.seen).toContain('The user uses pnpm');
    expect(off.seen).not.toContain('aragon_capabilities');
    const all = await send(payload, { 'x-aragon-agent': 'off' });
    expect(all.seen).toBe(JSON.stringify(payload));
  });

  it('delivers a need parked by the gap detector or the fast model to a request with no keyword', async () => {
    enableCapability();
    const first = body([{ role: 'user', content: 'write the product page' }]);
    const conv = parseConversation('anthropic', first);
    if (!conv) throw new Error('conv');
    needStore().put({ conversationKey: keyOf(first), conv, needs: ['ai_image'], source: 'gap', now: Date.now() });
    const next = body([
      { role: 'user', content: 'write the product page' },
      { role: 'assistant', content: 'working on it' },
      { role: 'user', content: 'continue' },
    ]);
    const { seen } = await send(next);
    expect(seen).toContain('[ai_image]');
    expect(needStore().size).toBe(0);
  });

  it('still delivers parked needs for a conversation in the holdout arm (RV-2, AC-CA-14)', async () => {
    enableCapability();
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { reflection: { holdoutPercent: 50 } }));
    let text = '';
    for (let index = 0; index < 200 && !text; index += 1) {
      const candidate = `page number ${index}`;
      if (isHeldOut(keyOf(body([{ role: 'user', content: candidate }])), 50)) text = candidate;
    }
    expect(text).not.toBe('');
    const first = body([{ role: 'user', content: text }]);
    const conv = parseConversation('anthropic', first);
    if (!conv) throw new Error('conv');
    needStore().put({ conversationKey: keyOf(first), conv, needs: ['ai_image'], source: 'reflection', now: Date.now() });
    const { seen } = await send(
      body([
        { role: 'user', content: text },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'go on' },
      ]),
    );
    expect(seen).toContain('[ai_image]');
  });

  it('puts the parked needs back when the upstream refuses the request', async () => {
    enableCapability();
    const first = body([{ role: 'user', content: 'write the product page' }]);
    const conv = parseConversation('anthropic', first);
    if (!conv) throw new Error('conv');
    needStore().put({ conversationKey: keyOf(first), conv, needs: ['ai_image'], source: 'gap', now: Date.now() });
    const next = body([
      { role: 'user', content: 'write the product page' },
      { role: 'assistant', content: 'working' },
      { role: 'user', content: 'continue' },
    ]);
    await send(next, {}, 400);
    expect(needStore().size).toBe(1);
  });
});
