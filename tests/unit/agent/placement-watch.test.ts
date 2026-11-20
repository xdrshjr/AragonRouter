import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { createMemory } from '@/lib/agent/memory/repository';
import {
  PlacementWatch,
  placementWatch,
  resetPlacementWatchForTests,
} from '@/lib/agent/placement-watch';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetSkipRowsForTests } from '@/lib/agent/skips';
import { relay } from '@/lib/proxy';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, createMemberUser, jsonRequest, prepareTestEnv } from '../test-helpers';

const MODEL = 'Claude-Test';
const HOUR = 3_600_000;

describe('PlacementWatch (AC-69)', () => {
  it('turns suspect only at 5 refusals and a 20% share, per lower-cased model', () => {
    let now = 10 * HOUR;
    const watch = new PlacementWatch(() => now);
    for (let index = 0; index < 4; index += 1) watch.recordRejected('GPT-X');
    expect(watch.suspect('gpt-x')).toBe(false);
    watch.recordRejected('gpt-x');
    expect(watch.suspect('GPT-X')).toBe(true);
    for (let index = 0; index < 40; index += 1) watch.recordAccepted('gpt-x');
    expect(watch.suspect('gpt-x')).toBe(false);
    expect(watch.snapshot()).toEqual([{ modelId: 'gpt-x', accepted: 40, rejected: 5, suspect: false }]);
    now += 2 * HOUR;
    expect(watch.snapshot()).toEqual([]);
  });

  it('forgets events that slide out of the one hour window', () => {
    let now = 10 * HOUR;
    const watch = new PlacementWatch(() => now);
    for (let index = 0; index < 5; index += 1) watch.recordRejected('m');
    expect(watch.suspect('m')).toBe(true);
    now += HOUR - 60_000;
    watch.recordAccepted('m');
    expect(watch.suspect('m')).toBe(true);
    now += 10 * 60_000;
    expect(watch.suspect('m')).toBe(false);
  });

  it('holds at most 200 models, least recently seen first out', () => {
    const watch = new PlacementWatch(() => 5 * HOUR);
    for (let index = 0; index < 205; index += 1) watch.recordAccepted(`m-${index}`);
    const names = watch.snapshot().map((row) => row.modelId);
    expect(names).toHaveLength(200);
    expect(names).not.toContain('m-0');
    expect(names).toContain('m-204');
  });
});

interface Upstream {
  bodies: string[];
}

function upstream(status: number, seen: Upstream): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    seen.bodies.push(String(init?.body ?? ''));
    const ok = status >= 200 && status < 300;
    const payload = ok
      ? { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { type: 'error', error: { type: 'invalid_request_error', message: 'nope' } };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

async function send(userId: string, status: number, seen: Upstream, inject = true) {
  const body = { model: MODEL, max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] };
  const result = await relay({
    protocol: 'anthropic',
    request: jsonRequest('http://localhost/api/v1/messages', { headers: { 'x-api-key': 'ar-x' }, body }),
    body,
    apiKeyId: inject ? 'key-1' : null,
    ownerUserId: userId,
    fetchImpl: upstream(status, seen),
  });
  await result.response.text();
  return result;
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetSkipRowsForTests();
  resetPlacementWatchForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  createProvider({
    name: 'a',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
  upsertModelPolicy(MODEL, { memory: true });
});

function seedMemory(userId: string): void {
  createMemory(userId, { title: 'pm', body: 'uses pnpm', load: 'pinned' }, { perUserCap: 500 });
}

describe('passive placement alert (AC-69, R-19)', () => {
  it('counts a refused injected request once, never resends it and keeps the log row', async () => {
    const user = createMemberUser();
    seedMemory(user.id);
    const seen: Upstream = { bodies: [] };
    await send(user.id, 400, seen);
    expect(seen.bodies).toHaveLength(1);
    expect(placementWatch().snapshot()).toEqual([
      { modelId: 'claude-test', accepted: 0, rejected: 1, suspect: false },
    ]);
    expect(skipCounters().snapshot()).toContainEqual({ reason: 'inject_rejected', count: 1 });
    expect(queryOne<{ a: string | null }>('SELECT agent_applied AS a FROM request_logs')?.a).toBe('m1');
    bookkeeping().flush();
    const rows = queryAll<{ reason: string; status: string }>(
      "SELECT reason, status FROM agent_runs WHERE reason = 'inject_rejected'",
    );
    expect(rows).toEqual([{ reason: 'inject_rejected', status: 'skipped' }]);
  });

  it('writes at most one activity row per ten minutes however many refusals follow', async () => {
    const user = createMemberUser();
    seedMemory(user.id);
    const seen: Upstream = { bodies: [] };
    for (let index = 0; index < 3; index += 1) await send(user.id, 422, seen);
    bookkeeping().flush();
    expect(queryAll("SELECT id FROM agent_runs WHERE reason = 'inject_rejected'")).toHaveLength(1);
    expect(placementWatch().snapshot()[0]?.rejected).toBe(3);
  });

  it('ignores 401, 403, 404, 408, 413 and 415 even on injected requests', async () => {
    const user = createMemberUser();
    seedMemory(user.id);
    const seen: Upstream = { bodies: [] };
    for (const status of [401, 403, 404, 408, 413, 415]) await send(user.id, status, seen);
    expect(placementWatch().snapshot()).toEqual([]);
    expect(skipCounters().snapshot().some((row) => row.reason === 'inject_rejected')).toBe(false);
  });

  it('counts successes as accepted and ignores 400s that carried no injection', async () => {
    const user = createMemberUser();
    const seen: Upstream = { bodies: [] };
    await send(user.id, 400, seen);
    expect(placementWatch().snapshot()).toEqual([]);
    seedMemory(user.id);
    await send(user.id, 200, seen);
    expect(placementWatch().snapshot()).toEqual([
      { modelId: 'claude-test', accepted: 1, rejected: 0, suspect: false },
    ]);
  });
});
