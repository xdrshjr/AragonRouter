import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateUser } from '@/lib/users';
import { setCapabilityEnabled } from '@/lib/media/catalog';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import {
  explainCapabilityChain,
  type ChainInput,
  type ChainStep,
  type ChainStepId,
} from '@/lib/agent/capability/chain';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { resolveAgentPlan, resetPolicyFastCacheForTests, type PlanResult } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, setTierGrant, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { patchPrefs, resetPrefsCacheForTests, setDisabledByAdmin } from '@/lib/agent/prefs';
import {
  OPS_MODEL,
  hostRequest,
  ownedKey,
  setupOps,
  systemKey,
  worldFingerprint,
  type OpsWorld,
} from './ops-fixtures';

const STEP_IDS: ChainStepId[] = [
  'layer',
  'agent_enabled',
  'subject',
  'member_agent',
  'model_policy',
  'tier_grant',
  'member_reflection',
  'member_capability_hints',
  'capability_master',
  'origin',
  'fast_model',
  'breaker',
  'usable_capability',
  'executor',
  'menu',
];

let world: OpsWorld;

beforeEach(() => {
  world = setupOps();
});

afterEach(() => {
  delete process.env.AGENT_LAYER;
});

function chainOf(patch: Partial<ChainInput> = {}): ChainStep[] {
  return explainCapabilityChain({
    keyId: world.keyId,
    modelKey: OPS_MODEL,
    request: hostRequest(),
    toolNames: ['Bash'],
    ...patch,
  });
}

function failing(steps: readonly ChainStep[]): Record<string, string> {
  return Object.fromEntries(steps.filter((step) => step.state === 'fail').map((s) => [s.id, s.code]));
}

function stepOf(steps: readonly ChainStep[], id: ChainStepId): ChainStep {
  const found = steps.find((step) => step.id === id);
  if (!found) throw new Error(`no step ${id}`);
  return found;
}

function setConfig(patch: Record<string, unknown>): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), patch));
  resetPolicyFastCacheForTests();
}

function dropCaches(): void {
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetAvailabilityCacheForTests();
}

describe('explainCapabilityChain (AC-CA2-19)', () => {
  it('lists the 15 gates in a fixed order and all of them pass on a fully open set-up', () => {
    const steps = chainOf();
    expect(steps.map((step) => step.id)).toEqual(STEP_IDS);
    expect(steps.every((step) => step.state === 'pass')).toBe(true);
    expect(steps.every((step) => /^[a-z_]+$/.test(step.code))).toBe(true);
  });

  const CASES: { name: string; id: ChainStepId; code: string; close: () => void }[] = [
    { name: 'the environment switch', id: 'layer', code: 'layer_off', close: () => { process.env.AGENT_LAYER = 'off'; } },
    { name: 'the agent master switch', id: 'agent_enabled', code: 'master_off', close: () => setConfig({ enabled: false }) },
    { name: 'a member who switched the agent off', id: 'member_agent', code: 'user_off', close: () => patchPrefs(world.userId, { enabled: false }) },
    { name: 'a member an administrator paused', id: 'member_agent', code: 'admin_disabled_user', close: () => setDisabledByAdmin(world.userId, true, 'abuse') },
    { name: 'a model that has reflection off', id: 'model_policy', code: 'model_not_enabled', close: () => upsertModelPolicy(OPS_MODEL, { reflection: false }) },
    { name: 'a tier without reflection', id: 'tier_grant', code: 'tier_denied', close: () => setTierGrant('reflection', 'basic', false) },
    { name: 'the member reflection switch', id: 'member_reflection', code: 'feature_user_off', close: () => patchPrefs(world.userId, { reflection: false }) },
    { name: 'the member capability-hints switch', id: 'member_capability_hints', code: 'capability_hints_off', close: () => patchPrefs(world.userId, { capabilityHints: false }) },
    { name: 'the capability master switch', id: 'capability_master', code: 'capability_off', close: () => setConfig({ capability: { enabled: false } }) },
    { name: 'a fast model that is not configured', id: 'fast_model', code: 'no_fast_model', close: () => setConfig({ fast: { target: null } }) },
    { name: 'nothing usable (every capability excluded)', id: 'usable_capability', code: 'nothing_usable', close: () => setConfig({ capability: { exclude: ['ai_image', 'video_search'] } }) },
  ];

  it.each(CASES)('reports $name and leaves every other gate as it was', ({ id, code, close }) => {
    const before = chainOf();
    close();
    dropCaches();
    const after = chainOf();
    expect(stepOf(after, id)).toEqual({ id, state: 'fail', code });
    const others = after.filter((step) => step.id !== id);
    const sameBefore = before.filter((step) => step.id !== id);
    // Gates are judged independently: closing one never changes another, except the ones that
    // are by definition not applicable without it (no fast model -> no breaker to look at) and the
    // arrival menu, which needs an origin, a usable capability and an executor (spec CG 6.5).
    const dependent = new Set<ChainStepId>(
      id === 'fast_model' ? ['breaker'] : id === 'usable_capability' ? ['menu'] : [],
    );
    for (const step of others) {
      if (dependent.has(step.id)) continue;
      expect(step).toEqual(sameBefore.find((entry) => entry.id === step.id));
    }
  });

  it('marks the breaker as not applicable without a fast model, and fails it when it is open', () => {
    setConfig({ fast: { target: null } });
    expect(stepOf(chainOf(), 'breaker')).toEqual({ id: 'breaker', state: 'not_applicable', code: 'no_fast_model' });
    setConfig({ fast: { target: { kind: 'provider', providerId: world.providerId, modelId: 'fast-x' } } });
    const { breaker } = loadAgentConfig();
    for (let i = 0; i < breaker.maxConsecutiveFailures; i += 1) fastBreaker().recordFailure('timeout', breaker);
    expect(stepOf(chainOf(), 'breaker')).toEqual({ id: 'breaker', state: 'fail', code: 'breaker_open' });
  });

  it('fails the origin gate when neither a public origin nor a host is known', () => {
    const steps = chainOf({ request: new Request('http://localhost/') });
    expect(stepOf(steps, 'origin')).toEqual({ id: 'origin', state: 'fail', code: 'capability_no_origin' });
    setConfig({ capability: { publicOrigin: 'https://router.example.com' } });
    expect(stepOf(chainOf({ request: new Request('http://localhost/') }), 'origin').state).toBe('pass');
  });

  it('judges the executor from the tool names and is not applicable without any', () => {
    expect(stepOf(chainOf({ toolNames: ['WebFetch'] }), 'executor')).toEqual({
      id: 'executor',
      state: 'fail',
      code: 'capability_no_executor',
    });
    expect(stepOf(chainOf({ toolNames: [] }), 'executor').state).toBe('fail');
    expect(stepOf(chainOf({ toolNames: undefined }), 'executor')).toEqual({
      id: 'executor',
      state: 'not_applicable',
      code: 'no_tools',
    });
    expect(stepOf(chainOf({ toolNames: ['mcp__x__run_command'] }), 'executor').state).toBe('pass');
  });

  it('fails nothing_usable when the capabilities are switched off in the media plane', () => {
    setCapabilityEnabled('ai_image', false, 'user:test');
    setCapabilityEnabled('video_search', false, 'user:test');
    dropCaches();
    expect(failing(chainOf())).toEqual({
      usable_capability: 'nothing_usable',
      menu: 'no_usable',
    });
  });

  describe('subject (dedicated case)', () => {
    it('fails for a system level key and marks every member-bound gate not applicable', () => {
      const steps = chainOf({ keyId: systemKey() });
      expect(stepOf(steps, 'subject')).toEqual({ id: 'subject', state: 'fail', code: 'no_subject' });
      for (const id of ['member_agent', 'tier_grant', 'member_reflection', 'member_capability_hints', 'usable_capability'] as const) {
        expect(stepOf(steps, id)).toEqual({ id, state: 'not_applicable', code: 'no_subject' });
      }
      expect(stepOf(steps, 'model_policy').state).toBe('pass');
    });

    it('fails for a key whose owner was disabled', () => {
      const other = ownedKey('dormant', 'key-dormant');
      updateUser(other.userId, { status: 'disabled' });
      expect(stepOf(chainOf({ keyId: other.keyId }), 'subject').code).toBe('no_subject');
    });

    it('tells an unknown key from a key without a subject', () => {
      expect(stepOf(chainOf({ keyId: 'no-such-key' }), 'subject')).toEqual({
        id: 'subject',
        state: 'fail',
        code: 'key_not_found',
      });
    });

    it('is not applicable without a key: the question is then about a default member of the tier', () => {
      const steps = chainOf({ keyId: undefined, tier: 'basic' });
      expect(stepOf(steps, 'subject')).toEqual({ id: 'subject', state: 'not_applicable', code: 'no_key' });
      expect(stepOf(steps, 'member_capability_hints').code).toBe('no_key');
      expect(stepOf(steps, 'tier_grant').state).toBe('pass');
      setTierGrant('reflection', 'basic', false);
      expect(stepOf(chainOf({ keyId: undefined, tier: 'basic' }), 'tier_grant').code).toBe('tier_denied');
    });
  });

  describe('member_capability_hints (dedicated case)', () => {
    it('is a switch of its own: reflection stays on while capability hints are off', () => {
      patchPrefs(world.userId, { capabilityHints: false });
      resetPrefsCacheForTests();
      const steps = chainOf();
      expect(failing(steps)).toEqual({ member_capability_hints: 'capability_hints_off' });
      expect(stepOf(steps, 'member_reflection').state).toBe('pass');
    });
  });

  it('lists every closed gate at once instead of stopping at the first', () => {
    process.env.AGENT_LAYER = 'off';
    patchPrefs(world.userId, { capabilityHints: false, reflection: false });
    setConfig({ capability: { enabled: false }, fast: { target: null } });
    dropCaches();
    expect(failing(chainOf({ toolNames: ['WebFetch'] }))).toEqual({
      layer: 'layer_off',
      member_reflection: 'feature_user_off',
      member_capability_hints: 'capability_hints_off',
      capability_master: 'capability_off',
      fast_model: 'no_fast_model',
      executor: 'capability_no_executor',
      menu: 'no_executor',
    });
  });

  it('exempts an administrator from the tier matrix, as the plan does', () => {
    setTierGrant('reflection', 'basic', false);
    setTierGrant('reflection', 'standard', false);
    setTierGrant('reflection', 'premium', false);
    const admin = ownedKey('boss', 'key-boss');
    updateUser(admin.userId, { role: 'admin' });
    expect(stepOf(chainOf({ keyId: admin.keyId }), 'tier_grant')).toEqual({
      id: 'tier_grant',
      state: 'pass',
      code: 'admin_exempt',
    });
  });

  it('writes nothing: no table row and no counter changes across a call', () => {
    const system = systemKey('key-sys-2');
    patchPrefs(world.userId, { capabilityHints: false });
    resetPrefsCacheForTests();
    const before = worldFingerprint();
    chainOf();
    chainOf({ keyId: system, toolNames: undefined });
    chainOf({ keyId: undefined });
    chainOf({ keyId: 'no-such-key' });
    expect(worldFingerprint()).toBe(before);
  });
});

/** What `resolveAgentPlan` says about the reflection feature for the same request. */
function planReasonOf(result: PlanResult): string | null {
  return result.ok ? (result.plan.skipped.reflection ?? null) : result.reason;
}

function planAllowsCapability(result: PlanResult): boolean {
  return result.ok && result.plan.capability;
}

describe('consistency with resolveAgentPlan (AC-CA2-19)', () => {
  function plan(): PlanResult {
    return resolveAgentPlan({
      keyId: world.keyId,
      ownerUserId: world.userId,
      modelKey: OPS_MODEL,
      headerOff: false,
    });
  }

  const SINGLE_FAULTS: { name: string; close: () => void }[] = [
    { name: 'layer', close: () => { process.env.AGENT_LAYER = 'off'; } },
    { name: 'agent master', close: () => setConfig({ enabled: false }) },
    { name: 'member agent off', close: () => patchPrefs(world.userId, { enabled: false }) },
    { name: 'admin paused', close: () => setDisabledByAdmin(world.userId, true, null) },
    { name: 'model policy', close: () => upsertModelPolicy(OPS_MODEL, { reflection: false }) },
    { name: 'tier', close: () => setTierGrant('reflection', 'basic', false) },
    { name: 'member reflection', close: () => patchPrefs(world.userId, { reflection: false }) },
    { name: 'no fast model', close: () => setConfig({ fast: { target: null } }) },
    {
      name: 'open breaker',
      close: () => {
        const { breaker } = loadAgentConfig();
        for (let i = 0; i < breaker.maxConsecutiveFailures; i += 1) {
          fastBreaker().recordFailure('timeout', breaker);
        }
      },
    },
  ];

  it('is quiet when nothing is closed: no failing gate and no skipped reflection', () => {
    expect(failing(chainOf())).toEqual({});
    expect(planReasonOf(plan())).toBeNull();
    expect(planAllowsCapability(plan())).toBe(true);
  });

  it.each(SINGLE_FAULTS)('first failing gate matches the plan reason: $name', ({ close }) => {
    close();
    dropCaches();
    const steps = chainOf();
    const first = steps.find((step) => step.state === 'fail');
    expect(first).toBeDefined();
    expect(first?.code).toBe(planReasonOf(plan()));
  });

  it.each(SINGLE_FAULTS)('capability reaches the member exactly when no gate before origin fails: $name', ({ close }) => {
    close();
    dropCaches();
    const gatesOfThePlan = chainOf().slice(0, STEP_IDS.indexOf('origin'));
    expect(planAllowsCapability(plan())).toBe(!gatesOfThePlan.some((step) => step.state === 'fail'));
  });

  it('agrees on the two capability-only switches, which the plan carries as `capability`', () => {
    patchPrefs(world.userId, { capabilityHints: false });
    dropCaches();
    expect(planAllowsCapability(plan())).toBe(false);
    expect(failing(chainOf())).toEqual({ member_capability_hints: 'capability_hints_off' });
    patchPrefs(world.userId, { capabilityHints: true });
    setConfig({ capability: { enabled: false } });
    dropCaches();
    expect(planAllowsCapability(plan())).toBe(false);
    expect(failing(chainOf())).toEqual({ capability_master: 'capability_off' });
  });

  it('lists both gates when the plan reports only one of two closed ones', () => {
    setTierGrant('reflection', 'basic', false);
    upsertModelPolicy(OPS_MODEL, { reflection: false });
    dropCaches();
    const closed = failing(chainOf());
    expect(closed).toEqual({ model_policy: 'model_not_enabled', tier_grant: 'tier_denied' });
    expect(Object.values(closed)).toContain(planReasonOf(plan()));
  });

  it('agrees for a system level key: no subject on either side', () => {
    const key = systemKey('key-sys-plan');
    const result = resolveAgentPlan({ keyId: key, ownerUserId: null, modelKey: OPS_MODEL, headerOff: false });
    expect(result).toEqual({ ok: false, reason: 'no_subject' });
    expect(chainOf({ keyId: key }).find((step) => step.state === 'fail')?.code).toBe('no_subject');
  });
});
