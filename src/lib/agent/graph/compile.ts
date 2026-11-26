/**
 * Definition → one node brief (spec GW §2.2, §2.5).
 *
 * The whole graph never rides along: a compiled 8-node graph is 3-5 KB, which both blows the
 * budget and invites the model to skip steps. What is injected is the *current* node plus the
 * names of its two or three next hops - the same conclusion EA's `nodeContextBudget` reaches.
 *
 * Three forms, degraded in the one order the spec fixes (never drop first):
 *   1. `full`    - goal + do + done-when + then; `instruction` is truncated to its 600-char head,
 *                  and further truncated until it fits the node's share of the sub-pool;
 *   2. `compact` - goal + done-when only, each clipped so the form has a ceiling of its own;
 *   3. `null`    - nothing placed at all, recorded as `degraded{kind:'graph', reason:'budget'}`.
 *
 * The units are the repository's own: ASCII costs 1, everything else 2 (`NON_ASCII_UNITS`).
 * That is why `graphUnits` is 1600 and not 700 - 700 would be about 350 Chinese characters.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { escapeFence, singleLine, unitsOf } from '@/lib/agent/text';
import type { GraphDefinition, GraphEdge, GraphForm, GraphNode } from '@/lib/agent/graph/types';

export interface GraphLine {
  runId: string;
  nodeId: string;
  workflowTitle: string;
  /** 1-based, printed as `2/5`. */
  stepIndex: number;
  stepTotal: number;
  purpose: string;
  instruction: string;
  doneWhen: string;
  then: { label: string; toTitle: string }[];
}

export interface CompileInput {
  definition: GraphDefinition;
  workflowTitle: string;
  nodeId: string;
  runId: string;
  stepIndex: number;
  stepTotal: number;
}

export interface CompileOptions {
  /** The graph sub-pool (`config.graph.budgetUnits`); defaults to the structural ceiling. */
  graphUnits?: number;
  /** Unused by the allocator (the pool is the graph's, not the node's) but kept for the API. */
  nodeBudgetUnits?: number;
}

export interface CompiledNode {
  line: GraphLine | null;
  form: GraphForm | null;
  units: number;
  reason: 'budget' | null;
}

/** The head of `instruction` that can ever reach the envelope, with an ellipsis when cut. */
export function instructionHead(text: string, chars: number = GRAPH_LIMITS.instructionChars): string {
  const all = [...text];
  return all.length <= chars ? text : `${all.slice(0, Math.max(0, chars - 1)).join('').trimEnd()}…`;
}

function nodeById(definition: GraphDefinition, id: string): GraphNode | null {
  return definition.nodes.find((node) => node.id === id) ?? null;
}

function titleOf(definition: GraphDefinition, id: string): string {
  const node = nodeById(definition, id);
  return node ? singleLine(node.title).slice(0, GRAPH_LIMITS.nodeTitleMax) : id;
}

/** The next hops, in edge order: names only, never their text. */
export function thenOf(definition: GraphDefinition, nodeId: string): { label: string; toTitle: string }[] {
  const out: { label: string; toTitle: string }[] = [];
  for (const edge of definition.edges) {
    if (edge.from !== nodeId) continue;
    out.push({
      label: singleLine(edge.label).slice(0, GRAPH_LIMITS.edgeLabelMax),
      toTitle: titleOf(definition, edge.to),
    });
    if (out.length >= GRAPH_LIMITS.thenMax) break;
  }
  return out;
}

function header(line: GraphLine, form: GraphForm | null): string {
  const extra = form === 'compact' ? ' form="compact"' : '';
  return `<aragon_graph v="gw-v1" run="${escapeFence(singleLine(line.runId))}" node="${escapeFence(
    singleLine(line.nodeId),
  )}" step="${line.stepIndex}/${line.stepTotal}"${extra}>`;
}

/** The exact text one line renders to; the budget and the envelope share this single copy. */
export function renderGraphLine(line: GraphLine, form: GraphForm = 'full'): string {
  const rows = [
    header(line, form),
    `workflow: ${escapeFence(singleLine(line.workflowTitle))}`,
    `goal: ${escapeFence(singleLine(line.purpose))}`,
  ];
  if (form === 'full' && line.instruction.length > 0) rows.push(`do: ${escapeFence(line.instruction)}`);
  rows.push(`done-when: ${escapeFence(singleLine(line.doneWhen))}`);
  if (form === 'full' && line.then.length > 0) {
    const then = line.then
      .map((entry) => `${escapeFence(singleLine(entry.label))} -> 「${escapeFence(singleLine(entry.toTitle))}」`)
      .join(' / ');
    rows.push(`then: ${then}`);
  }
  rows.push('</aragon_graph>');
  return rows.join('\n');
}

function baseLine(input: CompileInput, instruction: string): GraphLine {
  const node = nodeById(input.definition, input.nodeId);
  return {
    runId: input.runId,
    nodeId: input.nodeId,
    workflowTitle: input.workflowTitle,
    stepIndex: input.stepIndex,
    stepTotal: input.stepTotal,
    purpose: node?.purpose ?? '',
    instruction,
    doneWhen: node?.doneWhen ?? '',
    then: thenOf(input.definition, input.nodeId),
  };
}

/** Longest prefix of `text` whose rendered line fits `room`, or `null` when even a stub fails. */
function fitInstruction(input: CompileInput, text: string, room: number): { text: string; units: number } | null {
  const chars = [...text];
  const attempts: number[] = [];
  for (let end = chars.length; end > 0; end -= Math.max(1, Math.ceil(end / 6))) attempts.push(end);
  for (const end of attempts) {
    const candidate = end >= chars.length ? text : `${chars.slice(0, end).join('').trimEnd()}…`;
    const units = unitsOf(renderGraphLine(baseLine(input, candidate)));
    if (units <= room) return { text: candidate, units };
  }
  return null;
}

/** Clip one sentence so the compact form stays inside its own ceiling. */
function clipToUnits(text: string, maxUnits: number): string {
  if (unitsOf(text) <= maxUnits) return text;
  const chars = [...text];
  let end = chars.length;
  while (end > 0) {
    const candidate = `${chars.slice(0, end).join('').trimEnd()}…`;
    if (unitsOf(candidate) <= maxUnits) return candidate;
    end -= Math.max(1, Math.ceil(end / 8));
  }
  return '';
}

/**
 * Compile one node. The order is fixed by §2.5.1 and pinned by AC-GW-35: shorten the body,
 * then change the form, then drop the segment - never the other way round.
 */
export function compileNode(input: CompileInput, options: CompileOptions = {}): CompiledNode {
  const pool = options.graphUnits ?? GRAPH_LIMITS.graphUnits;
  const room = Math.min(pool, GRAPH_LIMITS.budgetUnitsMax);
  if (room < GRAPH_LIMITS.compactUnits) return { line: null, form: null, units: 0, reason: 'budget' };

  const head = instructionHead(nodeById(input.definition, input.nodeId)?.instruction ?? '');
  const full = baseLine(input, head);
  const fullUnits = unitsOf(renderGraphLine(full));
  if (room >= GRAPH_LIMITS.compactBelowUnits && fullUnits <= room) {
    return { line: full, form: 'full', units: fullUnits, reason: null };
  }
  // Step 1: shorten the body before changing the form.
  if (room >= GRAPH_LIMITS.compactBelowUnits) {
    const fitted = fitInstruction(input, head, room);
    const kept = fitted ? unitsOf(fitted.text) : 0;
    if (fitted && kept >= GRAPH_LIMITS.instructionMinUnits) {
      return { line: baseLine(input, fitted.text), form: 'full', units: fitted.units, reason: null };
    }
  }
  // Step 2: the compact form - goal + done-when, each clipped to what the form can hold.
  const compactRoom = Math.min(room, GRAPH_LIMITS.compactUnits);
  const compact = { ...baseLine(input, ''), instruction: '' };
  for (const share of [0.45, 0.35, 0.25, 0.15]) {
    const candidate: GraphLine = {
      ...compact,
      purpose: clipToUnits(compact.purpose, Math.floor(compactRoom * share)),
      doneWhen: clipToUnits(compact.doneWhen, Math.floor(compactRoom * (1 - share) * 0.7)),
    };
    const units = unitsOf(renderGraphLine(candidate, 'compact'));
    if (units <= compactRoom) return { line: candidate, form: 'compact', units, reason: null };
  }
  // Step 3: nothing fits at all.
  return { line: null, form: null, units: 0, reason: 'budget' };
}

/** The node that follows `from` on its unconditional edge, or `null` (used by the planner UI). */
export function nextOf(edges: readonly GraphEdge[], from: string): string | null {
  const edge = edges.find((entry) => entry.from === from && entry.when !== null && entry.when.op === 'always');
  return edge ? edge.to : null;
}
