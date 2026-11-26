import { getAgentLayerMode } from '@/lib/env';
import { isModelAllowedForTier, listModels, modelsForTier } from '@/lib/model-catalog';
import { getUserById } from '@/lib/users';
import type {
  ClientAgentStatusDto,
  OverviewDto,
  PreviewDto,
  PrefsDto,
} from '@/lib/agent/dto';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { listReveals } from '@/lib/agent/audit';
import { parseConversation } from '@/lib/agent/digest/messages';
import { listFastCandidates, resolveFastTarget } from '@/lib/agent/fast/target';
import { countGenesByStatus, exportGenes } from '@/lib/agent/gene/repository';
import { planCapabilityHints } from '@/lib/agent/capability/plan';
import type { CapabilityPlan } from '@/lib/agent/capability/types';
import { assembleInjection } from '@/lib/agent/inject/assemble';
import type { BudgetPlan } from '@/lib/agent/inject/budget';
import { countInbox } from '@/lib/agent/learn/inbox';
import { countMemoriesByStatus, exportMemories } from '@/lib/agent/memory/repository';
import { resolveAgentPlan } from '@/lib/agent/policy';
import { policyKey, listModelPolicies } from '@/lib/agent/policy-repo';
import { getPrefs, type AgentUserPrefs } from '@/lib/agent/prefs';
import { countRunsSince, listRuns } from '@/lib/agent/runs';
import { keyNamesOf, toRunDto } from '@/lib/agent/view';
import { AgentError, validationError } from '@/lib/agent/errors';
import type { AgentFeature, NeutralConversation } from '@/lib/agent/types';

const WEEK_MS = 7 * 86_400_000;

function fastDescription(config: AgentConfig): PrefsDto['fast'] {
  const resolved = resolveFastTarget(config.fast.target);
  if (!resolved) return null;
  const providers = [...new Set(listFastCandidates(resolved).map((candidate) => candidate.providerName))];
  return { label: resolved.label, providerName: providers.join(', ') };
}

export function effectiveLearning(prefs: AgentUserPrefs, config: AgentConfig): PrefsDto['effective'] {
  return {
    geneLearning: prefs.geneLearning ?? config.userDefaults.geneLearning,
    memoryLearning: prefs.memoryLearning ?? config.userDefaults.memoryLearning,
  };
}

export function prefsDto(userId: string, config: AgentConfig = loadAgentConfig()): PrefsDto {
  const prefs = getPrefs(userId);
  return {
    enabled: prefs.enabled,
    reflection: prefs.reflection,
    geneUse: prefs.geneUse,
    memoryUse: prefs.memoryUse,
    geneLearning: prefs.geneLearning,
    memoryLearning: prefs.memoryLearning,
    explicitCommands: prefs.explicitCommands,
    capabilityHints: prefs.capabilityHints,
    skillUse: prefs.skillUse,
    graphUse: prefs.graphUse,
    onboarded: prefs.onboardedAt !== null,
    disabledByAdmin: prefs.disabledByAdmin,
    disabledReason: prefs.disabledReason,
    effective: effectiveLearning(prefs, config),
    fast: fastDescription(config),
    layerOn: getAgentLayerMode() === 'on',
    masterOn: config.enabled,
    reveals: listReveals(userId, 10).map((at) => ({ at })),
  };
}

/**
 * Model names this member could be augmented on: the catalog models their plan can use, plus any
 * model an administrator configured by name (a model need not be in the catalog to be relayed).
 */
export function visibleModels(userId: string): string[] {
  const user = getUserById(userId);
  if (!user) return [];
  const isAdmin = user.role === 'admin';
  const catalog = isAdmin ? listModels().filter((m) => m.enabled) : modelsForTier(user.tier);
  const named = listModelPolicies()
    .map((policy) => policy.modelId)
    .filter((modelId) => isAdmin || isModelAllowedForTier(user.tier, modelId));
  return [...new Set([...catalog.map((model) => model.modelId), ...named])];
}

/** Public models for which at least one feature would run for this member. */
export function enabledModelsFor(userId: string): string[] {
  const out: string[] = [];
  for (const modelKey of visibleModels(userId)) {
    const planned = resolveAgentPlan({ keyId: 'console', ownerUserId: userId, modelKey, headerOff: false });
    if (planned.ok) out.push(modelKey);
  }
  return out;
}

export function overviewDto(userId: string, now: number = Date.now()): OverviewDto {
  const config = loadAgentConfig();
  const keys = keyNamesOf(userId);
  const counts = countRunsSince(now - WEEK_MS, userId);
  return {
    counts: { genes: countGenesByStatus(userId), memories: countMemoriesByStatus(userId) },
    week: { injected: counts.injected, reviews: counts.reviews, advice: counts.advice, learned: counts.learned },
    lastRuns: listRuns({ userId, limit: 5 }).rows.map((run) => toRunDto(run, keys)),
    inbox: countInbox(userId),
    layerOn: getAgentLayerMode() === 'on',
    masterOn: config.enabled,
    enabledModels: enabledModelsFor(userId),
    reflectionControlGroup: config.reflection.holdoutPercent > 0,
    reflectionMode: config.reflection.mode,
  };
}

/* ---- preview ------------------------------------------------------------------------- */

export interface PreviewRequest {
  model: string;
  message: string;
  conversation: { role: 'user' | 'assistant'; text: string }[];
  /** Tools the pretended client declares (`bash`, ...): decides card versus pointer. */
  toolNames: string[];
}

const MAX_CONTEXT = 12;
const MAX_PREVIEW_TOOLS = 8;

export function readPreviewRequest(body: Record<string, unknown>): PreviewRequest {
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!model || model.length > 200) throw validationError('model', 'model is required');
  if (!message || message.length > 8000) throw validationError('message', 'message must be 1 to 8000 characters');
  const raw = body.conversation;
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > MAX_CONTEXT)) {
    throw validationError('conversation', `conversation holds at most ${MAX_CONTEXT} entries`);
  }
  const conversation = (Array.isArray(raw) ? raw : []).map((entry: unknown, index) => {
    const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
    if (!role || typeof item.text !== 'string') {
      throw validationError(`conversation[${index}]`, 'each entry needs role user|assistant and text');
    }
    return { role, text: item.text.slice(0, 4000) } as const;
  });
  return { model, message, conversation, toolNames: readToolNames(body.toolNames) };
}

function readToolNames(raw: unknown): string[] {
  if (raw === undefined) return [];
  const isList = Array.isArray(raw) && raw.length <= MAX_PREVIEW_TOOLS;
  if (!isList || !raw.every((name) => typeof name === 'string' && name.length <= 64)) {
    throw validationError('toolNames', `toolNames holds at most ${MAX_PREVIEW_TOOLS} short names`);
  }
  return raw as string[];
}

function assertModelVisible(userId: string, model: string): void {
  const user = getUserById(userId);
  if (!user) throw validationError('model', 'unknown user');
  const allowed = user.role === 'admin' || isModelAllowedForTier(user.tier, model);
  if (!allowed) throw validationError('model', 'this model is not available for your plan');
}

export function toConversation(request: PreviewRequest): NeutralConversation | null {
  const messages = [
    ...request.conversation.map((entry) => ({ role: entry.role, content: entry.text })),
    { role: 'user', content: request.message },
  ];
  const tools = request.toolNames.map((name) => ({ name }));
  return parseConversation('anthropic', tools.length > 0 ? { messages, tools } : { messages });
}

/**
 * What the next message would be given: same plan, retrieval and composition as a live
 * request, but nothing is written, queued or sent to a model.
 */
export function previewInjection(
  userId: string,
  request: PreviewRequest,
  http: Request = new Request('http://localhost/'),
): PreviewDto {
  assertModelVisible(userId, request.model);
  const config = loadAgentConfig();
  const conv = toConversation(request);
  if (!conv) throw new AgentError('AGENT_VALIDATION', 'unable to read the message', { path: 'message' });
  const planned = resolveAgentPlan(
    { keyId: 'console', ownerUserId: userId, modelKey: request.model, headerOff: false },
    config,
  );
  const empty = { reflection: false, gene: false, memory: false } as Record<AgentFeature, boolean>;
  if (!planned.ok) {
    const skipped = { reflection: planned.reason, gene: planned.reason, memory: planned.reason };
    return {
      plan: { features: empty, skipped },
      block: null,
      lastUserText: conv.lastUserText,
      manifest: {
        guidance: [],
        genes: [],
        memories: [],
        capability: null,
        skills: [],
        units: 0,
        budgetUnits: config.inject.totalBudgetUnits,
      },
      degraded: [],
    };
  }
  const { plan } = planned;
  const { plan: capability } = planCapabilityHints({
    plan,
    conv,
    config,
    request: http,
    convKey: null,
    needs: null,
    preview: true,
  });
  const assembly = assembleInjection({ plan, conv, config, review: null, capability, notice: null });
  const budget = assembly.composition.plan;
  const guidanceTitles = new Map(assembly.guidance.map((entry) => [entry.id, entry.title]));
  const geneNames = new Map(assembly.genes.map((hit) => [hit.gene.id, hit.gene.name]));
  const titles = new Map([...assembly.pinned, ...assembly.related.map((hit) => hit.memory)].map((m) => [m.id, m.title]));
  return {
    plan: { features: plan.features, skipped: plan.skipped },
    block: assembly.composition.text,
    lastUserText: conv.lastUserText,
    manifest: {
      guidance: budget.guidance.map((entry) => ({
        id: entry.id,
        title: guidanceTitles.get(entry.id) ?? entry.id,
        always: entry.always,
      })),
      genes: budget.genes.map((gene) => ({ id: gene.id, name: geneNames.get(gene.id) ?? gene.id, score: gene.score, tier: gene.tier })),
      memories: budget.memories.map((memory) => ({
        id: memory.id,
        title: titles.get(memory.id) ?? memory.id,
        score: memory.pinned ? 1 : 0,
        pinned: memory.pinned,
      })),
      capability: capabilityManifest(assembly.composition.plan, capability),
      skills: budget.skill.map((entry) => ({
        id: entry.id,
        slug: assembly.skills.find((candidate) => candidate.id === entry.id)?.slug ?? entry.id,
        form: entry.form,
        units: entry.units,
      })),
      units: budget.units,
      budgetUnits: config.inject.totalBudgetUnits,
    },
    degraded: budget.degraded,
  };
}

function capabilityManifest(budget: BudgetPlan, planned: CapabilityPlan | null): PreviewDto['manifest']['capability'] {
  if (!planned || budget.capability.length === 0) return null;
  const units = budget.capability.reduce((sum, entry) => sum + entry.units, 0);
  return { ids: budget.capability.map((entry) => entry.id), mode: planned.mode, units };
}

/* ---- client self-check -------------------------------------------------------------------- */

export function clientStatus(ownerUserId: string | null): ClientAgentStatusDto {
  const config = loadAgentConfig();
  const layer = getAgentLayerMode();
  const base = { layer, enabled: config.enabled, subject: ownerUserId !== null } as const;
  if (!ownerUserId) {
    const capability = capabilityStatus(config, false);
    return { ...base, user: null, models: [], counts: { genes: 0, memories: 0, inbox: 0 }, capability };
  }
  const prefs = getPrefs(ownerUserId);
  const effective = effectiveLearning(prefs, config);
  const policies = new Map(listModelPolicies().map((policy) => [policy.modelIdLower, policy]));
  const models = visibleModels(ownerUserId).map((id) => {
    const policy = policies.get(policyKey(id));
    return {
      id,
      reflection: policy ? policy.reflection : config.defaults.reflection,
      reflectionMode: config.reflection.mode,
      gene: policy ? policy.gene : config.defaults.gene,
      memory: policy ? policy.memory : config.defaults.memory,
    };
  });
  return {
    ...base,
    user: {
      enabled: prefs.enabled,
      reflection: prefs.reflection,
      geneUse: prefs.geneUse,
      memoryUse: prefs.memoryUse,
      geneLearning: effective.geneLearning,
      memoryLearning: effective.memoryLearning,
    },
    models,
    counts: {
      genes: countGenesByStatus(ownerUserId).published,
      memories: countMemoriesByStatus(ownerUserId).active,
      inbox: countInbox(ownerUserId),
    },
    capability: capabilityStatus(
      config,
      prefs.enabled && prefs.reflection && prefs.capabilityHints &&
        models.some((model) => model.reflection),
    ),
  };
}

function capabilityStatus(config: AgentConfig, memberAllows: boolean): ClientAgentStatusDto['capability'] {
  const { enabled, sources, pass } = config.capability;
  return { enabled, active: enabled && memberAllows, sources: { ...sources }, pass: pass.enabled };
}

/* ---- export of everything ------------------------------------------------------------------- */

export function exportEverything(userId: string): Record<string, unknown> {
  const prefs = getPrefs(userId);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    prefs: { ...prefs, userId: undefined },
    genes: exportGenes(userId),
    memories: exportMemories(userId),
    runs: listRuns({ userId, limit: 100 }).rows,
  };
}
