import { listUsableCapabilities } from '@/lib/agent/capability/availability';
import { classifyExecutor } from '@/lib/agent/capability/executors';
import { resolveOrigin } from '@/lib/agent/capability/origin';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import {
  getModelPolicy,
  isTierAllowed,
  policyKey,
  type ModelPolicy,
} from '@/lib/agent/policy-repo';
import { getPrefs, type AgentUserPrefs } from '@/lib/agent/prefs';
import { findActiveApiKeyRecordById } from '@/lib/apikeys';
import { getAgentLayerMode } from '@/lib/env';
import { getUserById } from '@/lib/users';
import type { UserTier } from '@/lib/types';

/**
 * The 15 gates between "an Agent sends a request" and "its Agent receives a capability card or the
 * arrival menu", in the order a request meets them (spec CA2 15.4.11, spec CG 6.5). `code` is a
 * stable string, never free text: the console turns it into a sentence. Where a code names a
 * `SkipReason`, it is that same word.
 */
export type ChainStepId =
  | 'layer'
  | 'agent_enabled'
  | 'subject'
  | 'member_agent'
  | 'model_policy'
  | 'tier_grant'
  | 'member_reflection'
  | 'member_capability_hints'
  | 'capability_master'
  | 'origin'
  | 'fast_model'
  | 'breaker'
  | 'usable_capability'
  | 'executor'
  | 'menu';

export interface ChainStep {
  id: ChainStepId;
  state: 'pass' | 'fail' | 'not_applicable';
  code: string;
}

export interface ChainInput {
  /** The model name a client would send (the policy key); `''` reads as "no model policy". */
  modelKey: string;
  /** A real key to explain. Without one the question is about a default member of `tier`. */
  keyId?: string;
  /** Only used when there is no real key; a real owner's own tier wins. */
  tier?: UserTier;
  /** Where the origin of the card is read from, exactly as for a live request. */
  request: Request;
  /** The Agent's tool names; without them the `executor` gate is not applicable. */
  toolNames?: readonly string[];
  config?: AgentConfig;
}

/** Who the chain is about. `assumed` is a default member: the member switches are unknown. */
type Subject =
  | { kind: 'member'; userId: string; isAdmin: boolean; tier: UserTier; prefs: AgentUserPrefs }
  | { kind: 'assumed'; tier: UserTier }
  | { kind: 'none'; code: 'no_subject' | 'key_not_found' };

interface Context {
  input: ChainInput;
  config: AgentConfig;
  subject: Subject;
  policy: ModelPolicy | null;
}

const PLACEHOLDER_USER = 'chain-explain';

const pass = (id: ChainStepId, code = 'ok'): ChainStep => ({ id, state: 'pass', code });
const fail = (id: ChainStepId, code: string): ChainStep => ({ id, state: 'fail', code });
const notApplicable = (id: ChainStepId, code: string): ChainStep => ({
  id,
  state: 'not_applicable',
  code,
});
const gate = (id: ChainStepId, isPassing: boolean, failure: string): ChainStep =>
  isPassing ? pass(id) : fail(id, failure);

function subjectOf(input: ChainInput): Subject {
  if (input.keyId === undefined) return { kind: 'assumed', tier: input.tier ?? 'basic' };
  const key = findActiveApiKeyRecordById(input.keyId);
  if (!key) return { kind: 'none', code: 'key_not_found' };
  const user = key.ownerUserId ? getUserById(key.ownerUserId) : null;
  if (!user || user.status !== 'active') return { kind: 'none', code: 'no_subject' };
  const prefs = getPrefs(user.id);
  const isAdmin = user.role === 'admin';
  return { kind: 'member', userId: user.id, isAdmin, tier: user.tier, prefs };
}

/** A member-only gate: a real member is judged, anything else says why it was not. */
function memberGate(
  ctx: Context,
  id: ChainStepId,
  judge: (member: Extract<Subject, { kind: 'member' }>) => ChainStep,
): ChainStep {
  const { subject } = ctx;
  if (subject.kind === 'member') return judge(subject);
  return notApplicable(id, subject.kind === 'assumed' ? 'no_key' : subject.code);
}

function subjectStep(ctx: Context): ChainStep {
  const { subject } = ctx;
  if (subject.kind === 'member') return pass('subject');
  if (subject.kind === 'assumed') return notApplicable('subject', 'no_key');
  return fail('subject', subject.code);
}

function memberAgentStep(ctx: Context): ChainStep {
  return memberGate(ctx, 'member_agent', ({ prefs }) => {
    if (prefs.disabledByAdmin) return fail('member_agent', 'admin_disabled_user');
    return gate('member_agent', prefs.enabled, 'user_off');
  });
}

function reflectionStep(ctx: Context): ChainStep {
  return memberGate(ctx, 'member_reflection', ({ prefs }) =>
    gate('member_reflection', prefs.reflection, 'feature_user_off'),
  );
}

/** `decideCapability` reads `prefs.capabilityHints`: a switch of its own, not `reflection`. */
function capabilityHintsStep(ctx: Context): ChainStep {
  return memberGate(ctx, 'member_capability_hints', ({ prefs }) =>
    gate('member_capability_hints', prefs.capabilityHints, 'capability_hints_off'),
  );
}

function tierStep(ctx: Context): ChainStep {
  const { subject } = ctx;
  if (subject.kind === 'none') return notApplicable('tier_grant', subject.code);
  if (subject.kind === 'member' && subject.isAdmin) return pass('tier_grant', 'admin_exempt');
  return gate('tier_grant', isTierAllowed('reflection', subject.tier), 'tier_denied');
}

function modelPolicyStep(ctx: Context): ChainStep {
  const { policy, config } = ctx;
  const isOn = policy ? policy.reflection : config.defaults.reflection;
  return gate('model_policy', isOn, 'model_not_enabled');
}

function originStep(ctx: Context): ChainStep {
  const { publicOrigin } = ctx.config.capability;
  const origin = resolveOrigin({ publicOrigin, request: ctx.input.request });
  return gate('origin', origin !== null, 'capability_no_origin');
}

function hasFastModel(ctx: Context): boolean {
  const target = ctx.policy?.fastOverride ?? ctx.config.fast.target;
  return resolveFastTarget(target) !== null;
}

function breakerStep(ctx: Context): ChainStep {
  if (!hasFastModel(ctx)) return notApplicable('breaker', 'no_fast_model');
  return gate('breaker', !fastBreaker().isOpen(ctx.config.breaker), 'breaker_open');
}

/** The member's own account, or the assumed member: whoever availability would be asked about. */
function identityOf(
  subject: Exclude<Subject, { kind: 'none' }>,
): { userId: string; tier: UserTier; isAdmin: boolean } {
  if (subject.kind === 'member') {
    return { userId: subject.userId, tier: subject.tier, isAdmin: subject.isAdmin };
  }
  return { userId: PLACEHOLDER_USER, tier: subject.tier, isAdmin: false };
}

function usableStep(ctx: Context): ChainStep {
  const { subject } = ctx;
  if (subject.kind === 'none') return notApplicable('usable_capability', subject.code);
  const identity = identityOf(subject);
  const { exclude } = ctx.config.capability;
  const views = listUsableCapabilities({ ...identity, keyId: ctx.input.keyId ?? PLACEHOLDER_USER });
  const hasUsable = views.some((view) => !exclude.includes(view.id));
  return gate('usable_capability', hasUsable, 'nothing_usable');
}

function executorStep(ctx: Context): ChainStep {
  const { toolNames } = ctx.input;
  if (!toolNames) return notApplicable('executor', 'no_tools');
  const executor = classifyExecutor(toolNames);
  return gate('executor', executor === 'shell' || executor === 'script', 'capability_no_executor');
}

/**
 * The 15th step (spec CG 6.5): would a new task of this shape get the deterministic menu? The
 * chain has no conversation text, so it judges the switches, the origin, the usable set and the
 * executor; `no_arrival` and `already_shown` belong to a live request and are never reported here.
 */
function menuStep(ctx: Context): ChainStep {
  if (!ctx.config.capability.menu.enabled) return fail('menu', 'off');
  if (originStep(ctx).state === 'fail') return fail('menu', 'no_origin');
  if (usableStep(ctx).state === 'fail') return fail('menu', 'no_usable');
  const executor = executorStep(ctx);
  if (executor.state === 'fail') return fail('menu', 'no_executor');
  if (executor.state === 'not_applicable') return notApplicable('menu', executor.code);
  return pass('menu');
}

/**
 * Judge every gate on its own, in the order of the table above, and list all of them: unlike
 * `resolveAgentPlan`, which stops at its first veto, the administrator sees every closed gate at
 * once. It reads exactly what `resolveAgentPlan` and `decideCapability` read and writes nothing
 * (no counter, no store); the two availability / fast-target lookups are read caches only.
 *
 * Only the capability path is explained. `fast_model` and `breaker` do not block the deterministic
 * lexicon card, they block the fast-model sources (review and triage), so a failing one there does
 * not by itself mean "no card".
 */
export function explainCapabilityChain(input: ChainInput): ChainStep[] {
  const config = input.config ?? loadAgentConfig();
  const ctx: Context = {
    input,
    config,
    subject: subjectOf(input),
    policy: getModelPolicy(policyKey(input.modelKey)),
  };
  return [
    gate('layer', getAgentLayerMode() !== 'off', 'layer_off'),
    gate('agent_enabled', config.enabled, 'master_off'),
    subjectStep(ctx),
    memberAgentStep(ctx),
    modelPolicyStep(ctx),
    tierStep(ctx),
    reflectionStep(ctx),
    capabilityHintsStep(ctx),
    gate('capability_master', config.capability.enabled, 'capability_off'),
    originStep(ctx),
    gate('fast_model', hasFastModel(ctx), 'no_fast_model'),
    breakerStep(ctx),
    usableStep(ctx),
    executorStep(ctx),
    menuStep(ctx),
  ];
}
