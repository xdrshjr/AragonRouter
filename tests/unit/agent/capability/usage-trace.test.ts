import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { planCapabilityHints, type PlanHintsInput } from '@/lib/agent/capability/plan';
import {
  capabilityStates,
  resetCapabilityStatesForTests,
  type TaskLedger,
} from '@/lib/agent/capability/state';
import { CALLED_SINCE_SQL, calledSince } from '@/lib/agent/capability/usage-trace';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import { loadAgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';
import { enableCapability, setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const CONV_KEY = 'conv-trace';
const IMAGE_CALL = 'curl -X POST https://gw.test/api/v1/media/images/generations -d @body.json';
const NOW = 1_800_000_000_000;
const WINDOW = 1_800_000;

let userId = '';

function planOf(): AgentPlan {
  const planned = resolveAgentPlan({ keyId: 'key-1', ownerUserId: userId, modelKey: MODEL, headerOff: false });
  if (!planned.ok) throw new Error(`no plan: ${planned.reason}`);
  return planned.plan;
}

type RawMessage = Record<string, unknown>;

function userText(text: string): RawMessage {
  return { role: 'user', content: text };
}

function toolRound(arg: string, preview: string, id = 't1'): RawMessage[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: arg } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: preview }] },
  ];
}

function convOf(messages: RawMessage[], tools: string[] = ['Bash']): NeutralConversation {
  const body: Record<string, unknown> = { messages };
  if (tools.length > 0) body.tools = tools.map((name) => ({ name }));
  const conv = parseConversation('anthropic', body);
  if (!conv) throw new Error('unparseable');
  return conv;
}

function hints(conv: NeutralConversation, overrides: Partial<PlanHintsInput> = {}) {
  return planCapabilityHints({
    plan: planOf(),
    conv,
    config: loadAgentConfig(),
    request: new Request('http://internal/api/v1/messages', {
      headers: { host: 'gw.test', 'x-forwarded-proto': 'https' },
    }),
    convKey: CONV_KEY,
    needs: null,
    now: NOW,
    ...overrides,
  });
}

function counted(reason: string): number {
  return skipCounters().snapshot().find((row) => row.reason === reason)?.count ?? 0;
}

/** One media call in the gateway log for the key the plan uses. */
function logCall(capability: CapabilityId, status = 200, createdAt = NOW - 60_000): void {
  execute(
    `INSERT INTO request_logs (id, created_at, protocol, path, status, api_key_id, capability)
     VALUES (?, ?, 'media', '/api/v1/media/images/generations', ?, 'key-1', ?)`,
    [`log-${capability}-${status}-${createdAt}`, createdAt, status, capability],
  );
}

function seedTask(patch: Partial<TaskLedger> = {}): void {
  capabilityStates().update(
    CONV_KEY,
    {
      task: {
        hash: 'task-1',
        startedTurn: 1,
        ids: ['ai_image'],
        note: null,
        source: 'lexicon',
        reminders: 0,
        lastReminderTurn: 1,
        escalations: 0,
        waits: 0,
        retries: 0,
        retriedResultIds: [],
        terminal: false,
        lastError: null,
        mutedUntilTurn: 0,
        ...patch,
      },
      arrival: { hash: 'task-1', turn: 1 },
    },
    NOW,
  );
}

/** A continuation request that owes the ledger its reminder, with a tool round already done. */
function reminderRequest(): NeutralConversation {
  return convOf([userText('画一张猫的海报'), ...toolRound('ls', 'ok')]);
}

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetUnclassifiedToolsForTests();
  resetSkipCountersForTests();
  enableCapability({ menu: { enabled: false }, failureRecovery: { enabled: false } });
});

describe('calledSince (AC-CG-12, AC-CG-13)', () => {
  it('answers from the log, with the success test the adoption figure uses', () => {
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: NOW - WINDOW })).toBe(false);
    logCall('ai_image');
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: NOW - WINDOW })).toBe(true);
  });

  it('ignores a failure, another capability, another key and a call from before the window', () => {
    logCall('ai_image', 429);
    logCall('tts', 200);
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: NOW - WINDOW })).toBe(false);
    logCall('ai_image', 200, NOW - 2 * WINDOW);
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: NOW - WINDOW })).toBe(false);
    logCall('ai_image', 200, NOW - 60_000);
    expect(calledSince({ keyId: 'other', capability: 'ai_image', sinceMs: NOW - WINDOW })).toBe(false);
  });

  it('fails open when the query itself fails (CG-INV-7)', () => {
    execute('DROP TABLE request_logs');
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: 0 })).toBe(false);
  });

  it('answers from an existing index, never a table scan (AC-CG-14)', () => {
    const rows = queryAll<{ detail: string }>(`EXPLAIN QUERY PLAN ${CALLED_SINCE_SQL}`, [
      'key-1',
      'ai_image',
      0,
    ]);
    const plan = rows.map((row) => row.detail).join('\n');
    expect(plan).toContain('USING INDEX');
    // Either of the two existing indexes may win; what is forbidden is reading the whole table.
    const used = [...plan.matchAll(/USING (?:COVERING )?INDEX (idx_request_logs_[a-z_]+)/g)].map(
      (match) => match[1],
    );
    expect(used.length).toBeGreaterThan(0);
    for (const name of used) {
      expect(['idx_request_logs_api_key_id', 'idx_request_logs_capability']).toContain(name);
    }
    expect(plan).not.toContain('SCAN request_logs');
  });

  it('reports a broken query as an error, but a plain "no call" as an answer', () => {
    const onError = vi.fn();
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: 0 }, { onError })).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    execute('DROP TABLE request_logs');
    expect(calledSince({ keyId: 'key-1', capability: 'ai_image', sinceMs: 0 }, { onError })).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('the ledger uses the log when the history was compacted (AC-CG-12)', () => {
  it('silences an id the gateway saw being called and drops it from the ledger', () => {
    seedTask();
    logCall('ai_image');
    expect(hints(reminderRequest()).plan).toBeNull();
    expect(capabilityStates().get(CONV_KEY).task?.ids).toEqual([]);
    expect(counted('capability_usage_trace')).toBe(1);
  });

  it('still reminds when the log has no call for that key (the round-2 behaviour)', () => {
    seedTask();
    const outcome = hints(reminderRequest());
    expect(outcome.plan?.mode).toBe('reminder');
    expect(capabilityStates().get(CONV_KEY).task?.ids).toEqual(['ai_image']);
    expect(capabilityStates().get(CONV_KEY).task?.reminders).toBe(1);
  });

  it('queries at most maxCards capabilities per request (R-CG-4)', () => {
    enableCapability({
      menu: { enabled: false },
      failureRecovery: { enabled: false },
      maxCards: 1,
    });
    seedTask({ ids: ['ai_image', 'video_search'] });
    logCall('ai_image');
    logCall('video_search');
    hints(reminderRequest());
    // One lookup only, so one id is dropped and the other still comes back in the reminder.
    expect(capabilityStates().get(CONV_KEY).task?.ids).toEqual(['video_search']);
    expect(queryAll('SELECT id FROM request_logs')).toHaveLength(2);
  });

  it('leaves the ledger alone for a preview (dueLedger stays read-only, P1-11)', () => {
    seedTask();
    logCall('ai_image');
    const before = capabilityStates().get(CONV_KEY).task;
    expect(hints(reminderRequest(), { preview: true }).plan).toBeNull();
    expect(capabilityStates().get(CONV_KEY).task).toEqual(before);
    expect(counted('capability_usage_trace')).toBe(0);
  });

  it('keeps the reminder when passes are off but the capability was never called', () => {
    seedTask();
    const outcome = hints(reminderRequest());
    expect(outcome.plan?.head).toContain('ai_image');
    expect(outcome.plan?.head).toContain('you have not called it yet');
  });
});

describe('the image call helper stays honest', () => {
  it('names the endpoint the history scan looks for', () => {
    expect(IMAGE_CALL).toContain('/media/images/generations');
  });
});
