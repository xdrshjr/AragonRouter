import { beforeEach, describe, expect, it } from 'vitest';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { planCapabilityHints, type PlanHintsInput } from '@/lib/agent/capability/plan';
import {
  capabilityStates,
  resetCapabilityStatesForTests,
  type TaskLedger,
} from '@/lib/agent/capability/state';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import { loadAgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { skipCounters, resetSkipCountersForTests } from '@/lib/agent/counters';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import type { MediaErrorCode } from '@/lib/media/types';
import { enableCapability, setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const CONV_KEY = 'conv-closure';
const TASK = 'Build a landing page for a coffee shop called Bean There';
const HEADLINE = '画一张猫的海报';
const IMAGE_CALL = 'curl -X POST https://gw.test/api/v1/media/images/generations -d @body.json';
const NOW = 1_800_000_000_000;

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

function toolRound(preview: string, turn: number): RawMessage[] {
  return [
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: `t${turn}`, name: 'Bash', input: { command: IMAGE_CALL } }],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${turn}`, content: preview }] },
  ];
}

function errorBody(code: MediaErrorCode, message = 'nope'): string {
  return JSON.stringify({ error: { message, code } });
}

function convOf(messages: RawMessage[], tools: string[] = ['Bash']): NeutralConversation {
  const body: Record<string, unknown> = { messages };
  if (tools.length > 0) body.tools = tools.map((name) => ({ name }));
  const conv = parseConversation('anthropic', body);
  if (!conv) throw new Error('unparseable');
  return conv;
}

/** A task that went to the card and then failed `rounds` times, each in its own request. */
function failing(code: MediaErrorCode, rounds = 1): NeutralConversation {
  const messages = [userText(HEADLINE)];
  for (let index = 1; index <= rounds; index += 1) messages.push(...toolRound(errorBody(code), index));
  return convOf(messages);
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

function ledger(patch: Partial<TaskLedger> = {}): TaskLedger {
  return {
    hash: 'task-1',
    startedTurn: 1,
    ids: ['ai_image'],
    note: null,
    source: 'lexicon',
    reminders: 0,
    lastReminderTurn: 1,
    escalations: 0,
    waits: 0,
    terminal: false,
    lastError: null,
    mutedUntilTurn: 0,
    ...patch,
  };
}

function seedTask(task: TaskLedger): void {
  capabilityStates().update(CONV_KEY, { task, arrival: { hash: task.hash, turn: 1 } }, NOW);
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
  enableCapability({ menu: { enabled: true }, failureRecovery: { enabled: true } });
});

describe('recover: the pass expired (AC-CG-08)', () => {
  it('mints a new pass and says so, at most passRefreshMax times', () => {
    const first = hints(failing('authentication_error'));
    expect(first.plan?.mode).toBe('continue');
    expect(first.plan?.head).toContain('The previous pass expired; this one is new.');
    const pass = /Bearer (arp1\.[A-Za-z0-9_.-]+)/.exec(first.plan?.head ?? '')?.[1] ?? '';
    expect(pass.startsWith('arp1.')).toBe(true);
    expect(capabilityStates().get(CONV_KEY).refreshes).toBe(1);

    for (let round = 2; round <= CAPABILITY_LIMITS.passRefreshMax; round += 1) {
      expect(hints(failing('authentication_error', round)).plan?.mode).toBe('continue');
    }
    expect(capabilityStates().get(CONV_KEY).refreshes).toBe(CAPABILITY_LIMITS.passRefreshMax);
    // The budget is spent: the next identical failure falls through to the reminder path.
    const spent = hints(failing('authentication_error', CAPABILITY_LIMITS.passRefreshMax + 1));
    expect(spent.plan?.head ?? '').not.toContain('The previous pass expired');
    expect(counted('capability_failure_recover')).toBe(CAPABILITY_LIMITS.passRefreshMax);
  });
});

describe('escalate: the request shape, once per task (AC-CG-10)', () => {
  it('sends a parameter-level block once, with the documented fields', () => {
    const outcome = hints(failing('invalid_request'));
    expect(outcome.plan?.mode).toBe('card');
    expect(outcome.plan?.version).toBe('cap-v2');
    expect(outcome.plan?.reactsTo).toBe('invalid_request');
    expect(outcome.plan?.head).toContain('prompt (string, required)');
    expect(outcome.plan?.head).toContain('count (integer, default 1)');
    // The guide travels on the compact card that the budget places next to the head.
    expect(outcome.plan?.items[0]?.full).toContain('Guide: GET /api/v1/capabilities/ai_image/guide');
    const total = (outcome.plan?.head.length ?? 0) + (outcome.plan?.items[0]?.full.length ?? 0);
    expect(total).toBeLessThanOrEqual(CAPABILITY_LIMITS.escalateMaxChars);
    expect(capabilityStates().get(CONV_KEY).task?.escalations).toBe(1);
    expect(counted('capability_failure_escalate')).toBe(1);
  });

  it('never spends the ledger counters of the task (carryLedger)', () => {
    seedTask(ledger({ reminders: 2, lastReminderTurn: 1 }));
    const outcome = hints(failing('invalid_request'));
    expect(outcome.plan?.mode).toBe('card');
    const task = capabilityStates().get(CONV_KEY).task;
    expect(task?.reminders).toBe(2);
    expect(task?.startedTurn).toBe(1);
    expect(task?.escalations).toBe(1);
    expect(task?.lastError).toBe('invalid_request');
  });

  it('does not escalate twice for the same task', () => {
    expect(hints(failing('invalid_request')).plan?.mode).toBe('card');
    const again = hints(failing('invalid_request'));
    expect(again.plan?.head ?? '').not.toContain('The request body takes:');
  });

  it('respects the switch that turns the parameter block off', () => {
    enableCapability({ menu: { enabled: true }, failureRecovery: { enabled: true, escalate: false } });
    const outcome = hints(failing('invalid_request'));
    expect(outcome.plan?.head ?? '').not.toContain('The request body takes:');
  });
});

describe('wait: one line, then silence (AC-CG-11)', () => {
  it('says what happened once and mutes the next turns', () => {
    const first = hints(failing('quota_exceeded'));
    expect(first.plan?.mode).toBe('continue');
    expect(first.plan?.head).toContain('code: quota_exceeded');
    expect(first.plan?.head).toContain('Retrying now would likely hit the same state');
    const task = capabilityStates().get(CONV_KEY).task;
    expect(task?.waits).toBe(1);
    expect(task?.mutedUntilTurn).toBe(4);

    // Requests inside the mute window carry no block at all, not even another wait line.
    expect(hints(failing('quota_exceeded', 2)).plan).toBeNull();
    expect(hints(failing('quota_exceeded', 3)).plan).toBeNull();
    expect(counted('capability_failure_wait')).toBe(1);
  });

  it('stops waiting after waitPerTaskMax', () => {
    for (let round = 1; round <= CAPABILITY_LIMITS.waitPerTaskMax; round += 1) {
      const outcome = hints(failing('quota_exceeded', round * 3));
      expect(outcome.plan?.head ?? '').toContain('code: quota_exceeded');
    }
    expect(capabilityStates().get(CONV_KEY).task?.waits).toBe(CAPABILITY_LIMITS.waitPerTaskMax);
    const beyond = hints(failing('quota_exceeded', (CAPABILITY_LIMITS.waitPerTaskMax + 1) * 3));
    expect(beyond.plan?.head ?? '').not.toContain('code: quota_exceeded');
  });
});

describe('terminal: the task is over (AC-CG-09)', () => {
  it('says it once, points at the Studio, and stays quiet afterwards', () => {
    const outcome = hints(failing('tier_denied'));
    expect(outcome.plan?.mode).toBe('pointer');
    expect(outcome.plan?.head).toContain('is not available for this API key (code: tier_denied)');
    expect((outcome.plan?.head.length ?? 0)).toBeLessThanOrEqual(CAPABILITY_LIMITS.terminalMaxChars);
    expect(outcome.plan?.head).toContain('https://gw.test/console/media');
    const task = capabilityStates().get(CONV_KEY).task;
    expect(task?.terminal).toBe(true);
    expect(task?.ids).toEqual([]);
    expect(hints(failing('tier_denied')).plan).toBeNull();
    expect(counted('capability_failure_terminal')).toBe(1);
  });

  it('reaches a session that only ever received the menu (openLedgerFromFailure)', () => {
    expect(hints(convOf([userText(TASK)])).plan?.mode).toBe('menu');
    expect(capabilityStates().get(CONV_KEY).task).toBeNull();
    const menuHash = capabilityStates().get(CONV_KEY).menu?.hash;

    // The Agent now really tries, and the call is denied for good.
    const conv = convOf([userText(TASK), ...toolRound(errorBody('tier_denied'), 1)]);
    const outcome = hints(conv);
    expect(outcome.plan?.mode).toBe('pointer');
    const task = capabilityStates().get(CONV_KEY).task;
    expect(task?.hash).toBe(menuHash);
    expect(task?.terminal).toBe(true);
    expect(counted('capability_failure_terminal')).toBe(1);
  });

  it('keeps the Studio line only while pointers are on', () => {
    enableCapability({
      menu: { enabled: true },
      failureRecovery: { enabled: true },
      studioPointer: false,
    });
    const outcome = hints(failing('capability_unavailable'));
    expect(outcome.plan?.head).not.toContain('/console/media');
    expect(outcome.plan?.head).toContain('so retrying will not work');
  });
});

describe('the closure respects the switch and the budget', () => {
  it('injects nothing at all when failure recovery is off (CG-INV-1)', () => {
    enableCapability({ menu: { enabled: true }, failureRecovery: { enabled: false } });
    expect(hints(failing('tier_denied')).plan).toBeNull();
    expect(counted('capability_failure_terminal')).toBe(0);
  });

  it('previews the block without writing any state', () => {
    const outcome = hints(failing('tier_denied'), { preview: true });
    expect(outcome.plan?.mode).toBe('pointer');
    expect(capabilityStates().get(CONV_KEY).task).toBeNull();
  });
});
