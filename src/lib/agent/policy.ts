import { getAgentLayerMode } from '@/lib/env';
import { getUserById } from '@/lib/users';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { skipCounters } from '@/lib/agent/counters';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import { getModelPolicy, isTierAllowed, policyKey, type ModelPolicy } from '@/lib/agent/policy-repo';
import { getPrefs, type AgentUserPrefs } from '@/lib/agent/prefs';
import {
  AGENT_FEATURES,
  type AgentFeature,
  type AgentPlan,
  type AgentTier,
  type FastTarget,
  type LearningMode,
  type ReflectionSettings,
  type ResolvedFastTarget,
  type SkipReason,
} from '@/lib/agent/types';

export interface PlanInput {
  keyId: string;
  /** `api_keys.owner_user_id`: `null` is a system level key, which never has a subject. */
  ownerUserId: string | null;
  /** The model name the client sent: the policy key. */
  modelKey: string;
  /** `x-aragon-agent: off`: a request may only ever downgrade. */
  headerOff: boolean;
  /** `x-aragon-capabilities: off`: switches only capability awareness off for this request. */
  capabilityHeaderOff?: boolean;
  /** `x-aragon-skills: off`: switches only skill cards off for this request. */
  skillHeaderOff?: boolean;
  /** `x-aragon-graph: off`: switches only graph workflows off for this request. */
  graphHeaderOff?: boolean;
}

export type PlanResult = { ok: true; plan: AgentPlan } | { ok: false; reason: SkipReason };

interface Subject {
  userId: string;
  isAdmin: boolean;
  tier: AgentTier;
}

/** Steps 1-6: whole-request vetoes. */
function checkGlobal(
  input: PlanInput,
  config: AgentConfig,
): { reason: SkipReason } | { subject: Subject; prefs: AgentUserPrefs } {
  if (getAgentLayerMode() === 'off') return { reason: 'layer_off' };
  if (!config.enabled) return { reason: 'master_off' };
  const user = input.ownerUserId ? getUserById(input.ownerUserId) : null;
  if (!user || user.status !== 'active') return { reason: 'no_subject' };
  if (input.headerOff) return { reason: 'header_off' };
  const prefs = getPrefs(user.id);
  if (prefs.disabledByAdmin) return { reason: 'admin_disabled_user' };
  if (!prefs.enabled) return { reason: 'user_off' };
  return { subject: { userId: user.id, isAdmin: user.role === 'admin', tier: user.tier }, prefs };
}

function userSwitch(prefs: AgentUserPrefs, feature: AgentFeature): boolean {
  if (feature === 'reflection') return prefs.reflection;
  return feature === 'gene' ? prefs.geneUse : prefs.memoryUse;
}

function policySwitch(policy: ModelPolicy | null, config: AgentConfig, feature: AgentFeature): boolean {
  return policy ? policy[feature] : config.defaults[feature];
}

/** Steps 7-9, per feature: tier matrix, model policy, the user's own switch. */
function decideFeature(
  feature: AgentFeature,
  context: { subject: Subject; prefs: AgentUserPrefs; policy: ModelPolicy | null; config: AgentConfig },
): SkipReason | null {
  const { subject, prefs, policy, config } = context;
  if (!subject.isAdmin && !isTierAllowed(feature, subject.tier)) return 'tier_denied';
  if (!policySwitch(policy, config, feature)) return 'model_not_enabled';
  if (!userSwitch(prefs, feature)) return 'feature_user_off';
  return null;
}

function effectiveLearning(prefs: AgentUserPrefs, config: AgentConfig): AgentPlan['learning'] {
  const notOnboarded =
    prefs.onboardedAt === null && prefs.geneLearning === null && prefs.memoryLearning === null;
  if (notOnboarded) return { gene: 'off', memory: 'off' };
  return {
    gene: prefs.geneLearning ?? config.userDefaults.geneLearning,
    memory: prefs.memoryLearning ?? config.userDefaults.memoryLearning,
  };
}

function reflectionSettings(config: AgentConfig, policy: ModelPolicy | null): ReflectionSettings {
  return {
    ...config.reflection,
    everyTurns: policy?.reflectionEvery ?? config.reflection.everyTurns,
    focus: policy?.focus ?? config.reflection.focus,
  };
}

const FAST_CACHE_MS = 2000;
const fastCache = new Map<string, { at: number; value: ResolvedFastTarget | null }>();

function resolveFast(policy: ModelPolicy | null, config: AgentConfig): ResolvedFastTarget | null {
  const target: FastTarget | null = policy?.fastOverride ?? config.fast.target;
  if (!target) return null;
  const key = JSON.stringify(target);
  const hit = fastCache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < FAST_CACHE_MS) return hit.value;
  const value = resolveFastTarget(target);
  fastCache.set(key, { at: now, value });
  return value;
}

export function resetPolicyFastCacheForTests(): void {
  fastCache.clear();
}

interface BackgroundGate {
  reflection: SkipReason | null;
  learning: SkipReason | null;
  fast: ResolvedFastTarget | null;
}

/** Steps 10-11: reflection and learning also need a usable fast model and a closed breaker. */
function backgroundGate(policy: ModelPolicy | null, config: AgentConfig): BackgroundGate {
  const fast = resolveFast(policy, config);
  if (!fast) return { reflection: 'no_fast_model', learning: 'no_fast_model', fast: null };
  if (fastBreaker().isOpen(config.breaker)) {
    return { reflection: 'breaker_open', learning: 'breaker_open', fast };
  }
  return { reflection: null, learning: null, fast };
}

interface CapabilityVerdictInput {
  config: AgentConfig;
  prefs: AgentUserPrefs;
  reflectionAllowed: boolean;
}

/** Spec CA 5.3: the master switch, the reflection feature's own vetoes, the header, the member. */
function decideCapability(input: PlanInput, context: CapabilityVerdictInput): boolean {
  const { config, prefs, reflectionAllowed } = context;
  if (!config.capability.enabled || !reflectionAllowed) return false;
  if (input.capabilityHeaderOff) {
    skipCounters().record('capability_header_off');
    return false;
  }
  return prefs.capabilityHints;
}

/**
 * Skills need neither the fast model nor reflection (spec SK 5.3): the master switch, the
 * request header and the member's own switch, in that order. Nothing here can throw.
 */
function decideSkill(input: PlanInput, context: { config: AgentConfig; prefs: AgentUserPrefs }): boolean {
  const { config, prefs } = context;
  if (!config.skill.enabled) return false;
  if (input.skillHeaderOff) {
    skipCounters().record('skill_header_off');
    return false;
  }
  if (!prefs.skillUse) {
    skipCounters().record('skill_user_off');
    return false;
  }
  return config.skill.retrieveTopK > 0;
}

/**
 * Graph workflows need neither the fast model nor reflection to be *allowed* (spec GW §2.4).
 *
 * The order is fixed and mirrors {@link decideSkill}: master switch, request header, the
 * member's own switch, then a retrieval slot. Without a fast model the deterministic
 * nomination still runs and parks its candidate for the next review beat, so a gateway that
 * has no fast model configured degrades the feature instead of switching it off.
 */
function decideGraph(input: PlanInput, context: { config: AgentConfig; prefs: AgentUserPrefs }): boolean {
  const { config, prefs } = context;
  if (!config.graph.enabled) return false;
  if (input.graphHeaderOff) {
    skipCounters().record('graph_header_off');
    return false;
  }
  if (!prefs.graphUse) {
    skipCounters().record('graph_user_off');
    return false;
  }
  return config.graph.triggerTopK > 0;
}

function limitLearning(mode: LearningMode, allowed: boolean): LearningMode {
  return allowed ? mode : 'off';
}

/**
 * The one function that answers "does this request get augmented, and with what" (spec 5.3).
 * Pure reads, first veto wins for the whole request; the per-feature vetoes accumulate in
 * `skipped`. Injection (genes, memory) never depends on the fast model; reflection and
 * learning do. Learning additionally needs the user's own, explicit onboarding (RV-4) and the
 * matching feature to be on for this model.
 */
export function resolveAgentPlan(input: PlanInput, config: AgentConfig = loadAgentConfig()): PlanResult {
  const global = checkGlobal(input, config);
  if ('reason' in global) return { ok: false, reason: global.reason };
  const { subject, prefs } = global;
  const policy = getModelPolicy(policyKey(input.modelKey));
  const skipped: AgentPlan['skipped'] = {};
  const features = { reflection: false, gene: false, memory: false } as Record<AgentFeature, boolean>;
  for (const feature of AGENT_FEATURES) {
    const veto = decideFeature(feature, { subject, prefs, policy, config });
    if (veto) skipped[feature] = veto;
    else features[feature] = true;
  }
  // Capability awareness only needs the reflection *feature* to be allowed; the fast model is
  // optional for it (the lexicon works without one), so the verdict is taken before the gate.
  const capability = decideCapability(input, { config, prefs, reflectionAllowed: features.reflection });
  const skill = decideSkill(input, { config, prefs });
  const graph = decideGraph(input, { config, prefs });
  const gate = backgroundGate(policy, config);
  if (features.reflection && gate.reflection) {
    skipped.reflection = gate.reflection;
    features.reflection = false;
  }
  const modes = effectiveLearning(prefs, config);
  const wantsLearning = modes.gene !== 'off' || modes.memory !== 'off';
  const learning = {
    gene: limitLearning(modes.gene, features.gene && gate.learning === null),
    memory: limitLearning(modes.memory, features.memory && gate.learning === null),
  };
  if (!wantsLearning && prefs.onboardedAt === null) skipped.learning = 'not_onboarded';
  else if (wantsLearning && gate.learning) skipped.learning = gate.learning;
  const active =
    features.reflection ||
    features.gene ||
    features.memory ||
    capability ||
    skill ||
    graph ||
    learning.gene !== 'off' ||
    learning.memory !== 'off';
  if (!active) {
    return { ok: false, reason: skipped.gene ?? skipped.memory ?? skipped.reflection ?? 'model_not_enabled' };
  }
  // The master switch stays silent while the whole plan is rejected (exactly like
  // `capability.enabled`); once a request *is* augmented, "skills were off for it" is the
  // signal an administrator needs to see.
  if (!skill && !config.skill.enabled) skipCounters().record('skill_master_off');
  if (!graph && !config.graph.enabled) skipCounters().record('graph_master_off');
  return {
    ok: true,
    plan: {
      userId: subject.userId,
      keyId: input.keyId,
      modelKey: input.modelKey,
      isAdmin: subject.isAdmin,
      tier: subject.tier,
      guidance: config.guidance.enabled,
      features,
      capability,
      skill,
      graph,
      learning,
      fast: gate.fast,
      reflection: reflectionSettings(config, policy),
      placement: policy?.placement ?? config.inject.placement,
      skipped,
    },
  };
}
