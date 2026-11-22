import { listUsableCapabilities } from '@/lib/agent/capability/availability';
import { classifyExecutor, type ExecutorClass } from '@/lib/agent/capability/executors';
import { detectIntent } from '@/lib/agent/capability/intent';
import { planCapabilityHints } from '@/lib/agent/capability/plan';
import type { CapabilityMode } from '@/lib/agent/capability/types';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { validationError } from '@/lib/agent/errors';
import { assembleInjection } from '@/lib/agent/inject/assemble';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';
import { USER_TIERS, type UserTier } from '@/lib/types';

const TEXT_MAX = 1000;
const TOOLS_MAX = 64;
const TOOL_NAME_MAX = 64;

export interface CapabilityDryRunRequest {
  text: string;
  toolNames: string[];
  tier: UserTier;
  locale: 'en' | 'zh-CN';
}

export interface CapabilityDryRunDto {
  hits: { id: CapabilityId; rule: string }[];
  executor: ExecutorClass;
  usable: CapabilityId[];
  unmet: CapabilityId[];
  mode: CapabilityMode | 'none';
  /** The block as it would be sent, with a placeholder pass; `null` when nothing would be sent. */
  envelope: string | null;
  units: number;
  reasons: string[];
}

/**
 * Validate the body of the dry run (spec CA 7.4).
 *
 * @throws AgentError `AGENT_VALIDATION` when a field is out of range.
 */
export function readCapabilityDryRun(body: Record<string, unknown>): CapabilityDryRunRequest {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length === 0 || text.length > TEXT_MAX) {
    throw validationError('text', `text must be 1 to ${TEXT_MAX} characters`);
  }
  const tools = body.toolNames ?? [];
  const isNames =
    Array.isArray(tools) &&
    tools.length <= TOOLS_MAX &&
    tools.every((name) => typeof name === 'string' && name.length > 0 && name.length <= TOOL_NAME_MAX);
  if (!isNames) throw validationError('toolNames', `toolNames holds at most ${TOOLS_MAX} short names`);
  const tier = body.tier === undefined ? 'basic' : USER_TIERS.find((entry) => entry === body.tier);
  if (!tier) throw validationError('tier', 'tier must be basic, standard or premium');
  const locale = body.locale === 'zh-CN' ? 'zh-CN' : 'en';
  return { text, toolNames: tools as string[], tier, locale };
}

/** A member-shaped plan that is always capability-aware, so a dry run works before the switch is on. */
function dryRunPlan(request: CapabilityDryRunRequest, config: AgentConfig): AgentPlan {
  return {
    userId: 'dry-run',
    keyId: 'dry-run',
    modelKey: 'dry-run',
    isAdmin: false,
    tier: request.tier,
    guidance: false,
    features: { reflection: false, gene: false, memory: false },
    capability: true,
    learning: { gene: 'off', memory: 'off' },
    fast: null,
    reflection: { ...config.reflection },
    placement: 'tail',
    skipped: {},
  };
}

function conversationOf(request: CapabilityDryRunRequest): NeutralConversation {
  const tools = request.toolNames.map((name) => ({ name }));
  const body = { messages: [{ role: 'user', content: request.text }], ...(tools.length > 0 ? { tools } : {}) };
  const conv = parseConversation('anthropic', body);
  if (!conv) throw validationError('text', 'unable to read the text');
  return conv;
}

function reasonsOf(dto: Pick<CapabilityDryRunDto, 'hits' | 'usable' | 'unmet' | 'mode' | 'executor'>): string[] {
  if (dto.hits.length === 0) return ['no_intent'];
  const reasons: string[] = [];
  if (dto.unmet.length > 0) reasons.push('capability_unmet');
  if (dto.usable.length === 0) return [...reasons, 'nothing_usable'];
  if (dto.mode === 'pointer') reasons.push('capability_no_executor');
  if (dto.mode === 'none') reasons.push('nothing_placed');
  return reasons;
}

/**
 * What the router would add for this sentence and this kind of client (spec CA S-9): the hits,
 * the executor, what is usable now, and the rendered block with its budget. Read-only: no model
 * call, no real pass (a placeholder), nothing remembered and nothing counted.
 */
export function dryRunCapability(
  request: CapabilityDryRunRequest,
  http: Request,
  config: AgentConfig = loadAgentConfig(),
): CapabilityDryRunDto {
  const conv = conversationOf(request);
  const plan = dryRunPlan(request, config);
  const hits = detectIntent(conv).map((hit) => ({ id: hit.id, rule: hit.rule }));
  const executor = classifyExecutor(conv.toolNames);
  const outcome = planCapabilityHints({
    plan,
    conv,
    config,
    request: http,
    convKey: null,
    needs: null,
    preview: true,
  });
  const ready = new Set(listUsableCapabilities(plan).map((view) => view.id));
  const usable = hits.map((hit) => hit.id).filter((id) => ready.has(id));
  const unmet = hits.map((hit) => hit.id).filter((id) => !ready.has(id));
  const assembly = assembleInjection({ plan, conv, config, review: null, capability: outcome.plan, notice: null });
  const placed = assembly.composition.plan.capability.length > 0;
  const base = {
    hits,
    executor,
    usable,
    unmet,
    mode: placed && outcome.plan ? outcome.plan.mode : ('none' as const),
  };
  return {
    ...base,
    envelope: placed ? assembly.composition.text : null,
    units: assembly.composition.plan.capability.reduce((sum, row) => sum + row.units, 0),
    reasons: reasonsOf(base),
  };
}
