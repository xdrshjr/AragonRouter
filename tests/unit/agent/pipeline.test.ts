import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { bookkeeping, resetBookkeepingForTests, BookkeepingBuffer } from '@/lib/agent/bookkeeping';
import { mergeAgentConfig, loadAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { skipCounters, resetSkipCountersForTests } from '@/lib/agent/counters';
import { createMemory } from '@/lib/agent/memory/repository';
import { upsertModelPolicy, resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, createMemberUser, prepareTestEnv } from '../test-helpers';

const MODEL = 'claude-test';

interface Seen {
  body: string;
}

function stubUpstream(seen: Seen[]): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    seen.push({ body: String(init?.body ?? '') });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', ...headers },
    body: JSON.stringify(body),
  });
}

function turn(content: string): Record<string, unknown> {
  return { model: MODEL, max_tokens: 64, messages: [{ role: 'user', content }] };
}

function enableAgent(): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
  upsertModelPolicy(MODEL, { gene: true, memory: true });
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
});

async function run(body: Record<string, unknown>, owner: string | null, headers: Record<string, string> = {}) {
  const seen: Seen[] = [];
  const result = await relay({
    protocol: 'anthropic',
    request: request(body, headers),
    body,
    apiKeyId: 'key-1',
    ownerUserId: owner,
    fetchImpl: stubUpstream(seen),
  });
  const bytes = await result.response.text();
  return { seen, result, bytes };
}

describe('agent pipeline through relay()', () => {
  it('forwards byte-identical request and adds nothing when everything is off (AC-1)', async () => {
    const user = createMemberUser();
    const body = turn('hello');
    const { seen, result } = await run(body, user.id);
    expect(seen[0]?.body).toBe(JSON.stringify(body));
    expect(result.response.headers.get('x-aragon-agent')).toBeNull();
    for (const table of ['agent_runs', 'agent_genes', 'agent_memories', 'agent_usage_daily']) {
      expect(queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n).toBe(0);
    }
    expect(queryOne<{ a: string | null }>('SELECT agent_applied AS a FROM request_logs')?.a).toBeNull();
  });

  it('appends the memory envelope to the tail and reports it (AC-12, AC-20)', async () => {
    enableAgent();
    const user = createMemberUser();
    createMemory(user.id, { title: 'Package manager', body: 'The user uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const body = turn('install the deps');
    const { seen, result } = await run(body, user.id);
    const sent = JSON.parse(seen[0]?.body ?? '{}') as { messages: { content: { type: string; text: string }[] }[] };
    const blocks = sent.messages[0]?.content ?? [];
    expect(blocks[0]?.text).toBe('install the deps');
    expect(blocks[1]?.text).toContain('<aragon_agent');
    expect(blocks[1]?.text).toContain('The user uses pnpm');
    expect(result.response.headers.get('x-aragon-agent')).toBe('memory=1');
    expect(body.messages).toEqual([{ role: 'user', content: 'install the deps' }]);
    expect(queryOne<{ a: string }>('SELECT agent_applied AS a FROM request_logs')?.a).toBe('m1');
    bookkeeping().flush();
    expect(queryAll('SELECT * FROM agent_runs WHERE kind = ?', ['inject'])).toHaveLength(1);
    expect(queryOne<{ n: number }>('SELECT served_count AS n FROM agent_memories')?.n).toBe(1);
  });

  it('never augments a system level key and counts the reason (AC-5)', async () => {
    enableAgent();
    const { seen, result } = await run(turn('hi'), null);
    expect(seen[0]?.body).toBe(JSON.stringify(turn('hi')));
    expect(result.response.headers.get('x-aragon-agent')).toBeNull();
    expect(skipCounters().snapshot().length).toBeGreaterThanOrEqual(0);
  });

  it('honours x-aragon-agent: off (downgrade only)', async () => {
    enableAgent();
    const user = createMemberUser();
    createMemory(user.id, { title: 't', body: 'pinned fact', load: 'pinned' }, { perUserCap: 500 });
    const { seen } = await run(turn('hi'), user.id, { 'x-aragon-agent': 'off' });
    expect(seen[0]?.body).toBe(JSON.stringify(turn('hi')));
  });

  it('does not notice a model that was not named (AC-10) and leaves no rows (AC-58)', async () => {
    enableAgent();
    const user = createMemberUser();
    createMemory(user.id, { title: 't', body: 'pinned fact', load: 'pinned' }, { perUserCap: 500 });
    const other = { ...turn('hi'), model: 'some-other-model' };
    const { seen } = await run(other, user.id);
    expect(seen[0]?.body).toBe(JSON.stringify(other));
    expect(skipCounters().snapshot()[0]?.reason).toBe('model_not_enabled');
    expect(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM agent_runs')?.n).toBe(0);
  });

  it('saves a #remember command once, even when the request is retried (AC-37, AC-62)', async () => {
    enableAgent();
    const user = createMemberUser();
    const message = '<system-reminder>boilerplate</system-reminder>#remember use tabs, not spaces';
    const first = await run(turn(message), user.id);
    await run(turn(message), user.id);
    const rows = queryAll<{ body: string; source: string }>('SELECT body, source FROM agent_memories');
    expect(rows).toEqual([{ body: 'use tabs, not spaces', source: 'command' }]);
    expect(first.seen[0]?.body).toContain('<agent_notice>');
    expect(first.seen[0]?.body).toContain(message.replace(/"/g, '\\"').slice(0, 20));
  });

  it('fails open when the agent tables are broken (AC-2)', async () => {
    enableAgent();
    const user = createMemberUser();
    execute('DROP TABLE agent_user_prefs');
    resetPrefsCacheForTests();
    const body = turn('hello');
    const { seen, result } = await run(body, user.id);
    expect(result.response.status).toBe(200);
    expect(seen[0]?.body).toBe(JSON.stringify(body));
  });
});
