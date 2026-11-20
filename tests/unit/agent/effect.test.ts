import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { BookkeepingBuffer, bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { parseConversation } from '@/lib/agent/digest/messages';
import { isHeldOut } from '@/lib/agent/effect/holdout';
import { measureRequest } from '@/lib/agent/effect/measure';
import { loadArmTotals, purgeEffect } from '@/lib/agent/effect/repository';
import { effectDto } from '@/lib/agent/effect/service';
import { eraseUserAgentData } from '@/lib/agent/admin-service';
import { runMaintenanceBeat } from '@/lib/agent/maintenance';
import { beginAgentTurn } from '@/lib/agent/pipeline';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { createProvider } from '@/lib/providers';
import { UPSTREAM_ANTHROPIC_KEY, createMemberUser, prepareTestEnv } from '../test-helpers';

const MODEL = 'Claude-Test';

type Json = Record<string, unknown>;

function toolUse(id: string, name: string, input: Json): Json {
  return { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] };
}

function toolResult(id: string, isError: boolean): Json {
  return {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: 'out', is_error: isError }],
  };
}

/** An Anthropic mid-loop request: two assistant turns, the tail carries tool results. */
function anthropicLoop(goal: string, failed = false): Json {
  return {
    model: MODEL,
    max_tokens: 64,
    messages: [
      { role: 'user', content: goal },
      toolUse('t1', 'bash', { cmd: 'ls' }),
      toolResult('t1', false),
      toolUse('t2', 'bash', { cmd: 'make' }),
      toolResult('t2', failed),
    ],
  };
}

function openAiCall(id: string, count: number): Json {
  return {
    role: 'assistant',
    content: null,
    tool_calls: Array.from({ length: count }, (_unused, index) => ({
      id: `${id}${index}`,
      type: 'function',
      function: { name: 'sh', arguments: `{"c":"${id}${index}"}` },
    })),
  };
}

function openAiLoop(): Json {
  return {
    model: MODEL,
    messages: [
      { role: 'user', content: 'go' },
      openAiCall('a', 1),
      { role: 'tool', tool_call_id: 'a0', content: 'ok' },
      openAiCall('b', 2),
      { role: 'tool', tool_call_id: 'b0', content: 'ok' },
      { role: 'tool', tool_call_id: 'b1', content: 'Error: boom' },
    ],
  };
}

function begin(body: Json, owner: string) {
  return beginAgentTurn({
    protocol: 'anthropic',
    request: new Request('http://localhost/api/v1/messages', { method: 'POST' }),
    body,
    apiKeyId: 'key-1',
    ownerUserId: owner,
    conversationHint: null,
  });
}

function setup(holdoutPercent: number, policy: Json = { reflection: true, gene: true }): string {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 60_000 }));
  const provider = createProvider({
    name: 'a',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/',
    apiKey: UPSTREAM_ANTHROPIC_KEY,
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'haiku' } },
      reflection: { holdoutPercent },
    }),
  );
  upsertModelPolicy(MODEL, policy);
  return createMemberUser('effect-member').id;
}

function effectRows() {
  return queryAll<Record<string, string | number>>('SELECT * FROM agent_effect_daily ORDER BY arm');
}

function skipCount(reason: string): number {
  return skipCounters().snapshot().find((entry) => entry.reason === reason)?.count ?? 0;
}

describe('isHeldOut (AC-74)', () => {
  it('is deterministic and splits close to the requested percentage', () => {
    expect(isHeldOut('abc', 10)).toBe(isHeldOut('abc', 10));
    expect(isHeldOut('abc', 0)).toBe(false);
    let held = 0;
    for (let index = 0; index < 10_000; index += 1) {
      if (isHeldOut(`key-${index}-${(index * 7919) % 1013}`, 10)) held += 1;
    }
    expect(held).toBeGreaterThan(850);
    expect(held).toBeLessThan(1150);
  });
});

describe('measureRequest (AC-75)', () => {
  it('counts trailing results alike on both protocols', () => {
    const anthropic = parseConversation('anthropic', anthropicLoop('go', true));
    const openai = parseConversation('openai', openAiLoop());
    expect(anthropic && measureRequest(anthropic)).toEqual({ toolResults: 1, toolErrors: 1, repeatedCall: 0 });
    expect(openai && measureRequest(openai)).toMatchObject({ toolResults: 2, toolErrors: 1 });
  });

  it('measures nothing before the loop is under way or at a user tail', () => {
    const early = parseConversation('anthropic', {
      model: MODEL,
      messages: [{ role: 'user', content: 'go' }, toolUse('t1', 'bash', {}), toolResult('t1', false)],
    });
    expect(early && measureRequest(early)).toBeNull();
    const plain = parseConversation('anthropic', { model: MODEL, messages: [{ role: 'user', content: 'hi' }] });
    expect(plain && measureRequest(plain)).toBeNull();
  });

  it('flags a call made for a third time', () => {
    const messages: Json[] = [{ role: 'user', content: 'go' }];
    for (const id of ['1', '2', '3']) {
      messages.push(toolUse(id, 'edit', { f: 'a.ts' }), toolResult(id, false));
    }
    const conv = parseConversation('anthropic', { model: MODEL, messages });
    expect(conv && measureRequest(conv)?.repeatedCall).toBe(1);
  });
});

describe('arm assignment through beginAgentTurn (AC-74, AC-75)', () => {
  beforeEach(() => resetSkipCountersForTests());

  it('measures nothing and plans exactly as before when the control group is off', () => {
    const owner = setup(0);
    begin(anthropicLoop('go'), owner);
    bookkeeping().flush();
    expect(effectRows()).toEqual([]);
    expect(skipCount('reflection_holdout')).toBe(0);
  });

  it('splits conversations into both arms and counts each request once', () => {
    const owner = setup(50);
    for (let index = 0; index < 30; index += 1) begin(anthropicLoop(`goal number ${index}`), owner);
    bookkeeping().flush();
    const rows = effectRows();
    expect(new Set(rows.map((row) => row.arm))).toEqual(new Set(['treated', 'holdout']));
    expect(rows.reduce((sum, row) => sum + Number(row.requests), 0)).toBe(30);
    expect(skipCount('reflection_holdout')).toBeGreaterThan(0);
  });

  it('keeps genes injected for a control conversation (I2-INV-5)', () => {
    const owner = setup(50, { reflection: true, memory: true });
    const results = new Set<boolean | undefined>();
    for (let index = 0; index < 30; index += 1) {
      const turn = begin(anthropicLoop(`with memory ${index}`), owner);
      results.add(turn.active);
    }
    expect(results).toEqual(new Set([true]));
  });

  it('forwards a control request untouched when reflection was the only feature', () => {
    const owner = setup(50, { reflection: true });
    const active = new Set<boolean>();
    for (let index = 0; index < 30; index += 1) {
      active.add(begin(anthropicLoop(`only reflection ${index}`), owner).active);
    }
    bookkeeping().flush();
    expect(active.has(false)).toBe(true);
    const held = queryOne<{ n: number }>("SELECT SUM(requests) AS n FROM agent_effect_daily WHERE arm = 'holdout'");
    expect(Number(held?.n)).toBeGreaterThan(0);
  });

  it('adds up across flushes and holds no user or conversation column', () => {
    const owner = setup(50);
    const body = anthropicLoop('same conversation');
    begin(body, owner);
    bookkeeping().flush();
    begin(body, owner);
    bookkeeping().flush();
    expect(effectRows()).toHaveLength(1);
    expect(effectRows()[0]).toMatchObject({ requests: 2, conversations: 2, tool_results: 2 });
    const columns = queryAll<{ name: string }>('PRAGMA table_info(agent_effect_daily)').map((c) => c.name);
    expect(columns).not.toContain('user_id');
    expect(columns).not.toContain('conversation_key');
  });

  it('counts a conversation only on its first measurable request', () => {
    const owner = setup(50);
    const messages = (anthropicLoop('deep') as { messages: Json[] }).messages;
    messages.push(toolUse('t3', 'bash', { cmd: 'again' }), toolResult('t3', false));
    begin({ model: MODEL, max_tokens: 64, messages }, owner);
    bookkeeping().flush();
    expect(effectRows()[0]).toMatchObject({ requests: 1, conversations: 0 });
  });

  it('ignores requests without a measurable tail', () => {
    const owner = setup(50);
    begin({ model: MODEL, max_tokens: 8, messages: [{ role: 'user', content: 'hello' }] }, owner);
    bookkeeping().flush();
    expect(effectRows()).toEqual([]);
  });

  it('survives a user erasing their data and purges only old days', () => {
    const owner = setup(50);
    begin(anthropicLoop('erase me'), owner);
    bookkeeping().flush();
    eraseUserAgentData(owner);
    expect(effectRows()).toHaveLength(1);
    execute("UPDATE agent_effect_daily SET day = '2000-01-01'");
    begin(anthropicLoop('fresh one'), owner);
    bookkeeping().flush();
    expect(runMaintenanceBeat().effectPurged).toBe(1);
    expect(purgeEffect(180)).toBe(0);
    expect(effectRows()).toHaveLength(1);
  });
});

describe('effect view', () => {
  it('reports an empty comparison as insufficient and filters by model case-insensitively', () => {
    const owner = setup(50);
    begin(anthropicLoop('one'), owner);
    bookkeeping().flush();
    const all = effectDto(14, null);
    expect(all.comparison.verdict).toBe('insufficient');
    expect(all.holdoutPercent).toBe(50);
    expect(all.comparison.treated.requests + all.comparison.holdout.requests).toBe(1);
    const scoped = loadArmTotals(14, 'CLAUDE-test');
    expect(scoped.treated.requests + scoped.holdout.requests).toBe(1);
    expect(loadArmTotals(14, 'other').treated.requests).toBe(0);
  });
});
