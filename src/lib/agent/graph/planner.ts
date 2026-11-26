/**
 * Natural language → draft graph (spec GW §2.8, AC-GW-29, AC-GW-30).
 *
 * The planner never publishes and never writes `graph_workflows`: it produces a draft that has
 * already passed `validateGraph`, stores it on the job row, and waits for the member to press
 * "use this". One self-repair round is allowed - the model gets its own validation errors back
 * and tries once more - because a single missing fallback edge should not cost the member
 * their whole intent.
 *
 * The model's own words are never persisted: only the validated structure and its token counts.
 */
import { callFastModelUnguarded } from '@/lib/agent/fast/call';
import { parseStrictJson } from '@/lib/agent/fast/json';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import { loadAgentConfig } from '@/lib/agent/config';
import { GraphError, graphValidationError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { validateGraph, type GraphIssue } from '@/lib/agent/graph/validate';
import {
  GRAPH_NODE_KINDS,
  newNodeId,
  newEdgeId,
  type GraphDefinition,
  type GraphNode,
  type GraphNodeKind,
} from '@/lib/agent/graph/types';

export const GRAPH_PLAN_PROMPT_VERSION = 'gw-plan-v1-2026-11';

export const PLAN_SYSTEM = [
  'You turn a described multi-step process into one workflow graph for an AI agent.',
  'Answer with one JSON object and nothing else, shaped exactly like this:',
  '{"entryNodeId":"n_00000001","nodes":[{"id":"n_00000001","kind":"entry","title":"…",',
  '"purpose":"…","instruction":"…","doneWhen":"…","budgetUnits":400,"maxVisits":2,"timeoutTurns":3}],',
  '"edges":[{"id":"e_00000001","from":"n_00000001","to":"n_00000002","label":"然后","when":null}],',
  '"variables":[]}',
  `Node kinds: ${GRAPH_NODE_KINDS.join(', ')}.`,
  'Rules: exactly one entry node and at least one end node; 3 to 12 nodes; every node but an',
  'end has an outgoing edge; a branch node needs at least two outgoing edges and one of them',
  'must have "when":{"op":"always","left":"step.outcome","right":""}; titles at most 80',
  'characters, purposes and doneWhen at most 400, instruction at most 1200.',
  'Never invent tools the agent does not have: describe what to do, not which function to call.',
].join('\n');

interface ModelDraft {
  definition: GraphDefinition | null;
  promptTokens: number | null;
  completionTokens: number | null;
  modelLabel: string | null;
  error: GraphError | null;
}

/**
 * Normalise what the model wrote into the shape the validator expects.
 *
 * The model is asked for ids, and usually obeys; when it does not, ids are re-minted here
 * rather than rejected, because an id is bookkeeping and rejecting the whole draft over it
 * would waste the call. Everything a reader relies on (kinds, text, acyclic shape) is still
 * checked by `validateGraph` afterwards.
 */
export function normalizeDraft(raw: Record<string, unknown>): GraphDefinition | null {
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  const idMap = new Map<string, string>();
  const nodes: GraphNode[] = [];
  for (const entry of raw.nodes) {
    if (typeof entry !== 'object' || entry === null) continue;
    const node = entry as Record<string, unknown>;
    const oldId = typeof node.id === 'string' ? node.id : '';
    const id = /^n_[0-9a-f]{8}$/.test(oldId) ? oldId : newNodeId();
    if (oldId.length > 0) idMap.set(oldId, id);
    const kind = (GRAPH_NODE_KINDS as readonly string[]).includes(String(node.kind))
      ? (node.kind as GraphNodeKind)
      : 'step';
    nodes.push({
      id,
      kind,
      title: String(node.title ?? '').slice(0, GRAPH_LIMITS.nodeTitleMax),
      purpose: String(node.purpose ?? '').slice(0, GRAPH_LIMITS.purposeMax),
      instruction: String(node.instruction ?? '').slice(0, GRAPH_LIMITS.instructionMax),
      doneWhen: String(node.doneWhen ?? '').slice(0, GRAPH_LIMITS.doneWhenMax),
      budgetUnits: clampInt(node.budgetUnits, GRAPH_LIMITS.budgetUnitsMin, GRAPH_LIMITS.budgetUnitsMax, 400),
      maxVisits: clampInt(node.maxVisits, GRAPH_LIMITS.maxVisitsMin, GRAPH_LIMITS.maxVisitsMax, 2),
      timeoutTurns: clampInt(node.timeoutTurns, GRAPH_LIMITS.timeoutTurnsMin, GRAPH_LIMITS.timeoutTurnsMax, 3),
    });
  }
  const edges: GraphDefinition['edges'] = [];
  for (const entry of raw.edges) {
    if (typeof entry !== 'object' || entry === null) continue;
    const edge = entry as Record<string, unknown>;
    const from = idMap.get(String(edge.from)) ?? String(edge.from);
    const to = idMap.get(String(edge.to)) ?? String(edge.to);
    if (!nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to)) continue;
    const when = edge.when;
    edges.push({
      id: /^e_[0-9a-f]{8}$/.test(String(edge.id)) ? String(edge.id) : newEdgeId(),
      from,
      to,
      label: String(edge.label ?? 'then').slice(0, GRAPH_LIMITS.edgeLabelMax),
      when:
        typeof when === 'object' && when !== null && typeof (when as Record<string, unknown>).op === 'string'
          ? {
              op: (when as Record<string, unknown>).op as GraphDefinition['edges'][number]['when'] extends null
                ? never
                : NonNullable<GraphDefinition['edges'][number]['when']>['op'],
              left: String((when as Record<string, unknown>).left ?? 'step.outcome'),
              right: String((when as Record<string, unknown>).right ?? ''),
            }
          : null,
    });
  }
  const entryNodeId = idMap.get(String(raw.entryNodeId)) ?? nodes.find((node) => node.kind === 'entry')?.id ?? '';
  return { version: 1, entryNodeId, nodes, edges, variables: [] };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function issueSummary(issues: readonly GraphIssue[]): string {
  return issues
    .slice(0, 8)
    .map((entry) => `- ${entry.path}: ${entry.message}`)
    .join('\n');
}

async function askModel(
  intent: string,
  repair: string | null,
  call: typeof callFastModelUnguarded,
  target: NonNullable<ReturnType<typeof resolveFastTarget>>,
): Promise<ModelDraft> {
  const user = repair
    ? `${intent}\n\nYour previous answer was rejected by the validator:\n${repair}\nFix exactly these problems.`
    : intent;
  try {
    const result = await call({
      resolved: target,
      system: PLAN_SYSTEM,
      user: user.slice(0, 8000),
      maxTokens: 2000,
      timeoutMs: GRAPH_LIMITS.plannerTimeoutMs,
    });
    if (!result.ok) {
      return {
        definition: null,
        promptTokens: null,
        completionTokens: null,
        modelLabel: target.label,
        error: new GraphError('GRAPH_PLAN_UNAVAILABLE', `the planner model answered ${result.reason}`),
      };
    }
    const parsed = parseStrictJson(result.text, 65536);
    const definition = parsed ? normalizeDraft(parsed) : null;
    if (!definition) {
      return {
        definition: null,
        promptTokens: result.inputTokens,
        completionTokens: result.outputTokens,
        modelLabel: target.label,
        error: new GraphError('GRAPH_PLAN_FAILED', 'the planner did not answer with a workflow'),
      };
    }
    return {
      definition,
      promptTokens: result.inputTokens,
      completionTokens: result.outputTokens,
      modelLabel: target.label,
      error: null,
    };
  } catch (error) {
    return {
      definition: null,
      promptTokens: null,
      completionTokens: null,
      modelLabel: target.label,
      error: new GraphError(
        'GRAPH_PLAN_FAILED',
        `the planner call failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      ),
    };
  }
}

export interface PlanResult {
  definition: GraphDefinition | null;
  promptTokens: number | null;
  completionTokens: number | null;
  modelLabel: string | null;
  error: GraphError | null;
  repairs: number;
}

/**
 * Plan one graph: one call, then - if the structure is invalid - exactly one repair round that
 * feeds the validator's own messages back. A second failure is `GRAPH_PLAN_FAILED`, because a
 * model that cannot satisfy the rubric twice will not satisfy it on the fifth try either.
 */
export async function planGraph(
  intent: string,
  options: { call?: typeof callFastModelUnguarded } = {},
): Promise<PlanResult> {
  if (intent.trim().length === 0) {
    throw graphValidationError('intent', 'intent is required');
  }
  if (intent.length > GRAPH_LIMITS.planIntentMax) {
    throw graphValidationError('intent', `intent is limited to ${GRAPH_LIMITS.planIntentMax} characters`);
  }
  const config = loadAgentConfig();
  const target = config.fast.target ? resolveFastTarget(config.fast.target) : null;
  if (!target) {
    return {
      definition: null,
      promptTokens: null,
      completionTokens: null,
      modelLabel: null,
      error: new GraphError('GRAPH_PLAN_UNAVAILABLE', 'no fast model is configured for planning'),
      repairs: 0,
    };
  }
  const call = options.call ?? callFastModelUnguarded;
  const first = await askModel(intent, null, call, target);
  if (!first.definition) return { ...first, repairs: 0 };
  const validation = validateGraph(first.definition);
  if (validation.ok) {
    return {
      definition: first.definition,
      promptTokens: first.promptTokens,
      completionTokens: first.completionTokens,
      modelLabel: first.modelLabel,
      error: null,
      repairs: 0,
    };
  }
  const repaired = await askModel(intent, issueSummary(validation.issues), call, target);
  if (!repaired.definition) return { ...repaired, repairs: 1 };
  const second = validateGraph(repaired.definition);
  if (second.ok) {
    return {
      definition: repaired.definition,
      promptTokens: repaired.promptTokens,
      completionTokens: repaired.completionTokens,
      modelLabel: repaired.modelLabel,
      error: null,
      repairs: 1,
    };
  }
  return {
    definition: null,
    promptTokens: repaired.promptTokens,
    completionTokens: repaired.completionTokens,
    modelLabel: repaired.modelLabel,
    error: new GraphError('GRAPH_PLAN_FAILED', `the draft is still invalid: ${issueSummary(second.issues)}`),
    repairs: 1,
  };
}
