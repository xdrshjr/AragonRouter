import { beforeEach, describe, expect, it } from 'vitest';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import {
  PreflightGuard,
  enterPreflight,
  planPreflight,
  preflightGuard,
  preflightInFlight,
  resetPreflightForTests,
} from '@/lib/agent/reflection/preflight';
import type { AgentPlan, ReflectionSettings } from '@/lib/agent/types';
import { assistant, call, conversation, result, user } from './helpers/conv';

const SETTINGS: ReflectionSettings = {
  mode: 'preflight',
  everyTurns: 2,
  contextTurns: 3,
  maxChars: 600,
  maxPerConversation: 4,
  when: 'agentic',
  focus: '',
  ttlSec: 600,
};
const IDLE = { reviews: 0, lastReviewTurn: 0, lastLearnTurn: 0, inFlight: false };

function planOf(patch: Partial<AgentPlan> = {}): AgentPlan {
  return {
    userId: 'u',
    keyId: 'k',
    modelKey: 'm',
    isAdmin: false,
    tier: 'basic',
    guidance: false,
    features: { reflection: true, gene: false, memory: false },
    capability: false,
    skill: false,
    graph: false,
    learning: { gene: 'off', memory: 'off' },
    fast: { target: { kind: 'route', publicModelId: 'f' }, label: 'fast', protocol: 'anthropic' },
    reflection: SETTINGS,
    placement: 'tail',
    skipped: {},
    ...patch,
  };
}

/** `user, (assistant+tool_use, user+tool_result) x rounds`: a tool_result tail. */
function loop(rounds: number, failed = false) {
  const messages = [user('go')];
  for (let i = 0; i < rounds; i += 1) {
    messages.push(assistant('step', [call(`t${i}`, 'bash', 'npm test')]));
    messages.push(user('', [result(`t${i}`, failed && i === rounds - 1)]));
  }
  return conversation(messages);
}

beforeEach(() => resetPreflightForTests());

describe('planPreflight (AC-64/65: when a request waits)', () => {
  it('waits only on a tool_result tail whose turn is on the cadence', () => {
    const input = { plan: planOf(), state: IDLE, lastToolFailed: false };
    expect(planPreflight({ ...input, conv: loop(1) })).toEqual({ run: true, turn: 2 });
    expect(planPreflight({ ...input, conv: loop(2) })).toEqual({ run: false, reason: null });
    const text = conversation([user('go'), assistant('a'), user('more')]);
    expect(planPreflight({ ...input, conv: text })).toEqual({ run: false, reason: null });
  });

  it('does nothing in async mode, without reflection, or without a fast model', () => {
    const conv = loop(1);
    const base = { state: IDLE, lastToolFailed: false, conv };
    const after = planOf({ reflection: { ...SETTINGS, mode: 'after' } });
    expect(planPreflight({ ...base, plan: after }).run).toBe(false);
    const off = planOf({ features: { reflection: false, gene: true, memory: false } });
    expect(planPreflight({ ...base, plan: off }).run).toBe(false);
    expect(planPreflight({ ...base, plan: planOf({ fast: null }) }).run).toBe(false);
  });

  it('respects the per-conversation cap and the single-flight rule', () => {
    const base = { plan: planOf(), conv: loop(1), lastToolFailed: false };
    expect(planPreflight({ ...base, state: { ...IDLE, reviews: 4 } }).run).toBe(false);
    expect(planPreflight({ ...base, state: { ...IDLE, inFlight: true } }).run).toBe(false);
  });

  it('uses the failure signal only after the minimum gap (FAILURE_REVIEW_GAP)', () => {
    const conv = loop(2, true);
    const plan = planOf();
    const fresh = planPreflight({ plan, conv, state: IDLE, lastToolFailed: true });
    expect(fresh).toEqual({ run: true, turn: 3 });
    const soon = { ...IDLE, lastReviewTurn: 2 };
    expect(planPreflight({ plan, conv, state: soon, lastToolFailed: true }).run).toBe(false);
  });

  it('refuses the ninth concurrent wait without waiting (preflight_busy)', () => {
    for (let i = 0; i < AGENT_LIMITS.preflightMaxInFlight; i += 1) enterPreflight();
    expect(preflightInFlight()).toBe(AGENT_LIMITS.preflightMaxInFlight);
    const verdict = planPreflight({ plan: planOf(), conv: loop(1), state: IDLE, lastToolFailed: false });
    expect(verdict).toEqual({ run: false, reason: 'preflight_busy' });
  });
});

describe('PreflightGuard (RV2-3)', () => {
  it('cools down after five consecutive timeouts and recovers on the clock', () => {
    let now = 1_000;
    resetPreflightForTests(() => now);
    const guard = new PreflightGuard(() => now);
    for (let i = 0; i < AGENT_LIMITS.preflightSlowStreak - 1; i += 1) guard.record(true);
    expect(guard.isCooling()).toBe(false);
    guard.record(true);
    expect(guard.isCooling()).toBe(true);
    now += AGENT_LIMITS.preflightSlowCooldownMs + 1;
    expect(guard.isCooling()).toBe(false);
  });

  it('is cleared by a single non-timeout outcome', () => {
    const guard = new PreflightGuard(() => 0);
    for (let i = 0; i < 4; i += 1) guard.record(true);
    guard.record(false);
    for (let i = 0; i < 4; i += 1) guard.record(true);
    expect(guard.isCooling()).toBe(false);
  });

  it('makes planPreflight answer preflight_slow while cooling', () => {
    resetPreflightForTests(() => 5_000);
    for (let i = 0; i < AGENT_LIMITS.preflightSlowStreak; i += 1) preflightGuard('fast').record(true);
    const verdict = planPreflight({ plan: planOf(), conv: loop(1), state: IDLE, lastToolFailed: false });
    expect(verdict).toEqual({ run: false, reason: 'preflight_slow' });
  });
});

describe('guards are kept per fast model', () => {
  it('cools one model down without touching another, and a success elsewhere changes nothing', () => {
    let now = 0;
    resetPreflightForTests(() => now);
    for (let i = 0; i < AGENT_LIMITS.preflightSlowStreak; i += 1) preflightGuard('slow').record(true);
    preflightGuard('quick').record(false);
    expect(preflightGuard('slow').isCooling()).toBe(true);
    expect(preflightGuard('quick').isCooling()).toBe(false);
    now = AGENT_LIMITS.preflightSlowCooldownMs + 1;
    expect(preflightGuard('slow').isCooling()).toBe(false);
  });
});
