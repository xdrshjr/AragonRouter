import { listUsableCapabilities } from '@/lib/agent/capability/availability';
import { explainCapabilityChain, type ChainStep } from '@/lib/agent/capability/chain';
import { intakeCatalogue } from '@/lib/agent/capability/duty';
import { classifyExecutor, type ExecutorClass } from '@/lib/agent/capability/executors';
import { detectIntent } from '@/lib/agent/capability/intent';
import { runIntake, type IntakeDeps, type IntakeVerdict } from '@/lib/agent/capability/intake/run';
import { describeMenuDecision, type MenuDecision } from '@/lib/agent/capability/menu';
import { planCapabilityHints } from '@/lib/agent/capability/plan';
import type { CapabilityMode } from '@/lib/agent/capability/types';
import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { parseConversation, taskTextOf } from '@/lib/agent/digest/messages';
import { AgentError, validationError } from '@/lib/agent/errors';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import { assembleInjection } from '@/lib/agent/inject/assemble';
import { AGENT_LIMITS, CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { getModelPolicy, policyKey } from '@/lib/agent/policy-repo';
import type { TriageOutcome } from '@/lib/agent/turn-types';
import type { AgentPlan, NeutralConversation, ResolvedFastTarget } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';
import { USER_TIERS, type UserTier } from '@/lib/types';

const TEXT_MAX = 1000;
const TOOLS_MAX = 64;
const TOOL_NAME_MAX = 64;
const NAME_MAX = 200;
const MINUTE_MS = 60_000;

export interface CapabilityDryRunRequest {
  text: string;
  toolNames: string[];
  tier: UserTier;
  locale: 'en' | 'zh-CN';
  /** Also ask the real fast model to triage the sentence (one call, admin only, rate limited). */
  askFast?: boolean;
  /** The model name a client would send; selects the model policy the chain judges. */
  modelKey?: string;
  /** A real key whose owner the chain explains; without one, a default member of `tier`. */
  keyId?: string;
}

/** What the fast model's triage of the sentence came to; never the model's own words. */
export interface CapabilityDryRunIntake {
  kind: IntakeVerdict['kind'];
  needs: CapabilityId[];
  /** Sanitized by the same gate a live triage uses; `null` when absent or rejected. */
  note: string | null;
  noteRejected: boolean;
  latencyMs: number;
  /** The block the Agent would receive with this verdict, pass replaced by a placeholder. */
  envelope: string | null;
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
  /** Every gate between a request and a card, each judged on its own (always present). */
  chain: ChainStep[];
  /** What the deterministic arrival menu would do for this sentence (spec CG 4.7.5). */
  menu: MenuDecision;
  /** Only when `askFast` was true. */
  intake?: CapabilityDryRunIntake;
}

function readName(body: Record<string, unknown>, field: 'modelKey' | 'keyId'): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length === 0 || text.length > NAME_MAX) {
    throw validationError(field, `${field} must be 1 to ${NAME_MAX} characters`);
  }
  return text;
}

function readAskFast(body: Record<string, unknown>): boolean {
  if (body.askFast === undefined) return false;
  if (typeof body.askFast !== 'boolean') throw validationError('askFast', 'askFast must be a boolean');
  return body.askFast;
}

/**
 * Validate the body of the dry run (spec CA 7.4). `text` may be longer when the real fast model
 * is asked (spec CA2 15.6.3), because the triage window is longer than the lexicon's.
 *
 * @throws AgentError `AGENT_VALIDATION` when a field is out of range.
 */
export function readCapabilityDryRun(body: Record<string, unknown>): CapabilityDryRunRequest {
  const askFast = readAskFast(body);
  const textMax = askFast ? CAPABILITY_LIMITS.dryRunAskFastTextMax : TEXT_MAX;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length === 0 || text.length > textMax) {
    throw validationError('text', `text must be 1 to ${textMax} characters`);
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
  const modelKey = readName(body, 'modelKey');
  const keyId = readName(body, 'keyId');
  return {
    text,
    toolNames: tools as string[],
    tier,
    locale,
    ...(askFast ? { askFast } : {}),
    ...(modelKey === undefined ? {} : { modelKey }),
    ...(keyId === undefined ? {} : { keyId }),
  };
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
    skill: false,
    graph: false,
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

/** What a triage verdict adds to the request: the needs and the sentence that goes with them. */
interface TriageInput {
  needs: ReadonlyMap<CapabilityId, 'intake'>;
  note: string | null;
  /** The verdict as the planner sees it; only the menu reads it. */
  outcome: TriageOutcome | null;
}

/**
 * The dry run is a preview: nothing is remembered, so a synthetic conversation key is safe and it
 * is what lets the menu decision render (the menu remembers one per task, which needs a key).
 */
const DRY_RUN_CONV_KEY = 'dry-run';

interface PlacedBlock {
  /** `null` when nothing would be sent. */
  envelope: string | null;
  units: number;
  mode: CapabilityMode | 'none';
}

/** The planner and the assembler of a live request, run for a placeholder pass (nothing is stored). */
function placeBlock(
  request: CapabilityDryRunRequest,
  http: Request,
  config: AgentConfig,
  triage: TriageInput | null,
): PlacedBlock {
  const conv = conversationOf(request);
  const plan = dryRunPlan(request, config);
  const outcome = planCapabilityHints({
    plan,
    conv,
    config,
    request: http,
    convKey: DRY_RUN_CONV_KEY,
    needs: triage?.needs ?? null,
    note: triage?.note ?? null,
    triage: triage?.outcome ?? null,
    preview: true,
  });
  const assembly = assembleInjection({ plan, conv, config, review: null, capability: outcome.plan, notice: null });
  const placed = assembly.composition.plan.capability.length > 0;
  return {
    envelope: placed ? assembly.composition.text : null,
    units: assembly.composition.plan.capability.reduce((sum, row) => sum + row.units, 0),
    mode: placed && outcome.plan ? outcome.plan.mode : 'none',
  };
}

/**
 * What the router would add for this sentence and this kind of client (spec CA S-9): the hits,
 * the executor, what is usable now, the rendered block with its budget, and the chain of gates
 * a real request would have to pass. Read-only: no model call, no real pass (a placeholder),
 * nothing remembered and nothing counted. Asking the real fast model is a separate, explicit step
 * ({@link runCapabilityDryRun} with `askFast`).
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
  const block = placeBlock(request, http, config, null);
  const ready = new Set(listUsableCapabilities(plan).map((view) => view.id));
  const usable = hits.map((hit) => hit.id).filter((id) => ready.has(id));
  const unmet = hits.map((hit) => hit.id).filter((id) => !ready.has(id));
  const base = { hits, executor, usable, unmet, mode: block.mode };
  const menu = describeMenuDecision({
    plan,
    conv,
    config,
    convKey: DRY_RUN_CONV_KEY,
    triage: null,
    request: http,
    preview: true,
  });
  return {
    ...base,
    envelope: block.envelope,
    units: block.units,
    reasons: reasonsOf(base),
    menu,
    chain: explainCapabilityChain({
      modelKey: request.modelKey ?? '',
      keyId: request.keyId,
      tier: request.tier,
      request: http,
      toolNames: request.toolNames,
      config,
    }),
  };
}

/* ---- the real fast model, one triage (spec CA2 15.4.11) ----------------------------------- */

let askFastStarts: number[] = [];

/**
 * A sliding minute of at most `dryRunAskFastPerMinute` trials per process. The plain dry run has
 * no limit because it costs nothing; this one costs a model call, and an administrator's script
 * could otherwise burn the fast model's quota with it.
 */
function takeAskFastSlot(now: number): void {
  askFastStarts = askFastStarts.filter((at) => now - at < MINUTE_MS);
  const limit = CAPABILITY_LIMITS.dryRunAskFastPerMinute;
  if (askFastStarts.length >= limit) {
    throw new AgentError('AGENT_RATE_LIMITED', `at most ${limit} real fast-model trials per minute`, {
      limit,
      windowMs: MINUTE_MS,
    });
  }
  askFastStarts.push(now);
}

export interface DryRunDeps extends IntakeDeps {
  config?: AgentConfig;
  /** Epoch ms for the rate limit window. */
  now?: number;
}

/** The route passes no dependencies; a test installs a stubbed fast model here (never the network). */
let testDeps: DryRunDeps = {};

export function setDryRunDepsForTests(deps: DryRunDeps): void {
  testDeps = deps;
}

export function resetDryRunForTests(): void {
  askFastStarts = [];
  testDeps = {};
}

/**
 * The trial has to work before the switches are on, like the plain dry run: it asks with the
 * triage source and wording enabled, whatever the stored settings are.
 */
function trialConfig(config: AgentConfig): AgentConfig {
  const { capability } = config;
  return {
    ...config,
    capability: {
      ...capability,
      sources: { ...capability.sources, intake: true },
      intake: { ...capability.intake, enabled: true },
    },
  };
}

/** The fast model a request for this model name would use (the policy's override, else the default). */
function fastTargetOf(
  request: CapabilityDryRunRequest,
  config: AgentConfig,
): ResolvedFastTarget | null {
  const policy = request.modelKey ? getModelPolicy(policyKey(request.modelKey)) : null;
  return resolveFastTarget(policy?.fastOverride ?? config.fast.target);
}

const NOTHING_TO_ASK: IntakeVerdict = {
  kind: 'none',
  needs: [],
  note: null,
  noteRejected: false,
  invalid: 0,
  latencyMs: 0,
  inputTokens: null,
  outputTokens: null,
};

/**
 * One real triage of the sentence. It goes through `callFastModel` (the breaker is honoured and
 * fed, so a trial shows what production would get), and it books nothing: no quota, no
 * `agent_runs` row, no tokens, no `IntakeGuard` streak, no per-conversation memory.
 */
async function trialIntake(
  request: CapabilityDryRunRequest,
  http: Request,
  deps: DryRunDeps & { config: AgentConfig },
): Promise<CapabilityDryRunIntake> {
  const config = trialConfig(deps.config);
  const fast = fastTargetOf(request, config);
  if (!fast) throw new AgentError('AGENT_FAST_UNAVAILABLE', 'no usable fast model is configured');
  const catalogue = intakeCatalogue(dryRunPlan(request, config), config);
  // Production skips a member with nothing usable (`no_catalogue`); asking would test nothing.
  const verdict =
    catalogue.length === 0
      ? NOTHING_TO_ASK
      : await runIntake(
          {
            userId: 'dry-run',
            keyId: 'dry-run',
            modelKey: request.modelKey ?? 'dry-run',
            conversationKey: 'dry-run',
            arrival: { hash: 'dry-run', text: taskTextOf(conversationOf(request)), kind: 'first' },
            earlierGoal: null,
            catalogue,
            fast,
            timeoutMs: Math.min(config.fast.timeoutMs, AGENT_LIMITS.intakeLateMaxMs),
          },
          { callFast: deps.callFast },
        );
  const needs = new Map(verdict.needs.map((id) => [id, 'intake' as const]));
  const outcome: TriageOutcome | null =
    verdict.kind === 'need' ? 'hit' : verdict.kind === 'none' ? 'none' : null;
  const block = placeBlock(request, http, config, { needs, note: verdict.note, outcome });
  return {
    kind: verdict.kind,
    needs: [...verdict.needs],
    note: verdict.note,
    noteRejected: verdict.noteRejected,
    latencyMs: verdict.latencyMs,
    envelope: block.envelope,
  };
}

/**
 * The dry run behind the admin route. With `askFast` false (the default) it is exactly
 * {@link dryRunCapability}: no model call, nothing remembered or counted. With `askFast` true it
 * additionally makes one real fast-model call and adds `intake`.
 *
 * @throws AgentError `AGENT_RATE_LIMITED` past the per-minute limit; `AGENT_FAST_UNAVAILABLE` when
 *   no fast model is usable.
 */
export async function runCapabilityDryRun(
  request: CapabilityDryRunRequest,
  http: Request,
  deps: DryRunDeps = {},
): Promise<CapabilityDryRunDto> {
  const merged = { ...testDeps, ...deps };
  const config = merged.config ?? loadAgentConfig();
  if (!request.askFast) return dryRunCapability(request, http, config);
  takeAskFastSlot(merged.now ?? Date.now());
  const base = dryRunCapability(request, http, config);
  return { ...base, intake: await trialIntake(request, http, { ...merged, config }) };
}
