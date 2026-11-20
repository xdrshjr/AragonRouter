import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests } from '@/lib/agent/counters';
import * as cache from '@/lib/agent/guidance/cache';
import { createGuidance, getGuidance } from '@/lib/agent/guidance/repository';
import { hasWorkLeft } from '@/lib/agent/effect/arm';
import { createMemory } from '@/lib/agent/memory/repository';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { patchPrefs, resetPrefsCacheForTests } from '@/lib/agent/prefs';
import type { AgentPlan } from '@/lib/agent/types';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, createMemberUser, prepareTestEnv } from '../test-helpers';

const MODEL = 'claude-test';
const ADMIN = 'admin-1';

function stubUpstream(seen: string[]): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    seen.push(String(init?.body ?? ''));
    return new Response(
      JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
}

async function send(owner: string, text: string, headers: Record<string, string> = {}) {
  const body = { model: MODEL, max_tokens: 64, messages: [{ role: 'user', content: text }] };
  const seen: string[] = [];
  const result = await relay({
    protocol: 'anthropic',
    request: new Request('http://localhost/api/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', ...headers },
      body: JSON.stringify(body),
    }),
    body,
    apiKeyId: 'key-1',
    ownerUserId: owner,
    fetchImpl: stubUpstream(seen),
  });
  await result.response.text();
  return { sent: seen[0] ?? '', header: result.response.headers.get('x-aragon-agent'), body };
}

function configure(guidance: Record<string, unknown> | null, features = { gene: true, memory: true }): void {
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), { enabled: true, ...(guidance ? { guidance } : {}) }),
  );
  upsertModelPolicy(MODEL, features);
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  cache.invalidateGuidanceCache();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  createProvider({ name: 'a', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: UPSTREAM_ANTHROPIC_KEY });
});

afterEach(() => {
  bookkeeping().flush();
  vi.restoreAllMocks();
});

describe('guidance through relay()', () => {
  it('does not touch guidance while it is switched off, even with entries present (AC-85)', async () => {
    configure(null);
    createGuidance({ title: 'Rule', body: 'use tabs', always: true }, ADMIN);
    const user = createMemberUser();
    createMemory(user.id, { title: 'Pkg', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const spy = vi.spyOn(cache, 'loadGuidanceDocs');
    const { sent, header } = await send(user.id, 'hello there');
    expect(spy).not.toHaveBeenCalled();
    expect(sent).not.toContain('org_guidance');
    expect(sent).toContain('<aragon_agent v=\\"v1-2026-11\\">');
    expect(header).toBe('memory=1');
  });

  it('delivers matching guidance with counts in the header and the log (AC-94)', async () => {
    configure({ enabled: true });
    const entry = createGuidance({ title: 'Commit style', body: 'Use imperative mood', always: true }, ADMIN);
    const user = createMemberUser();
    createMemory(user.id, { title: 'Pkg', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const spy = vi.spyOn(cache, 'loadGuidanceDocs');
    const { sent, header } = await send(user.id, 'hello there');
    expect(spy).toHaveBeenCalled();
    expect(sent).toContain('<aragon_agent v=\\"v1-2026-11+org\\">');
    expect(sent).toContain('- [' + entry.id + '] Commit style: Use imperative mood');
    expect(header).toBe('guidance=1; memory=1');
    expect(queryOne<{ a: string }>('SELECT agent_applied AS a FROM request_logs')?.a).toBe('o1m1');
    bookkeeping().flush();
    expect(getGuidance(entry.id)?.servedCount).toBe(1);
    const row = queryOne<{ detail_json: string }>("SELECT detail_json FROM agent_runs WHERE kind = 'inject'");
    expect(JSON.parse(row?.detail_json ?? '{}').guidance).toEqual([
      { id: entry.id, title: 'Commit style', always: true },
    ]);
    expect(header).not.toContain(entry.id);
  });

  it('sends nothing extra when guidance is on but no entry matches (AC-86)', async () => {
    configure({ enabled: true });
    createGuidance({ title: 'Wrong model', body: 'x', always: true, models: ['gpt-x'] }, ADMIN);
    const user = createMemberUser();
    createMemory(user.id, { title: 'Pkg', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    const { sent, header } = await send(user.id, 'hello there');
    expect(sent).toContain('<aragon_agent v=\\"v1-2026-11\\">');
    expect(sent).not.toContain('org_guidance');
    expect(header).toBe('memory=1');
  });

  it('shows guidance alone as an o-only code (RV3-6)', async () => {
    configure({ enabled: true });
    createGuidance({ title: 'Terms', body: 'glossary', always: true }, ADMIN);
    const user = createMemberUser();
    const { header } = await send(user.id, 'hello');
    expect(header).toBe('guidance=1');
    expect(queryOne<{ a: string }>('SELECT agent_applied AS a FROM request_logs')?.a).toBe('o1');
  });

  it('never rides on a request that is not augmented (AC-88)', async () => {
    configure({ enabled: true });
    createGuidance({ title: 'Terms', body: 'glossary', always: true }, ADMIN);
    const user = createMemberUser();
    const off = await send(user.id, 'hello', { 'x-aragon-agent': 'off' });
    expect(off.sent).toBe(JSON.stringify(off.body));
    patchPrefs(user.id, { enabled: false });
    resetPrefsCacheForTests();
    const optedOut = await send(user.id, 'hello');
    expect(optedOut.sent).toBe(JSON.stringify(optedOut.body));
    patchPrefs(user.id, { enabled: true });
    resetPrefsCacheForTests();
    upsertModelPolicy(MODEL, { gene: false, memory: false });
    resetPolicyCachesForTests();
    const unlisted = await send(user.id, 'hello');
    expect(unlisted.sent).toBe(JSON.stringify(unlisted.body));
  });

  it('keeps a held-out, reflection-only conversation in the guidance run (AC-88)', () => {
    const plan = {
      features: { reflection: false, gene: false, memory: false },
      learning: { gene: 'off', memory: 'off' },
      guidance: true,
    } as AgentPlan;
    expect(hasWorkLeft(plan)).toBe(true);
    expect(hasWorkLeft({ ...plan, guidance: false })).toBe(false);
  });

  it('forwards the request without guidance when the table is broken but keeps genes (fail-open)', async () => {
    configure({ enabled: true });
    const user = createMemberUser();
    createMemory(user.id, { title: 'Pkg', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
    vi.spyOn(cache, 'loadGuidanceDocs').mockImplementation(() => {
      throw new Error('table is gone');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { sent, header } = await send(user.id, 'hello');
    expect(sent).toContain('uses pnpm');
    expect(sent).not.toContain('org_guidance');
    expect(header).toBe('memory=1');
    expect(queryAll('SELECT 1 FROM agent_runs WHERE status = ?', ['failed'])).toHaveLength(0);
  });
});
