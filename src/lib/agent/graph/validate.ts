/**
 * Pure validation of a graph definition (spec GW §2.2, rules V-GW-1 … V-GW-14).
 *
 * Nothing here touches the database, the network or the clock, so the console can run it on
 * every keystroke (400 ms debounce) and the routes can run it again at the boundary. The
 * vocabulary of issue codes is the same `GRAPH_*` set the routes answer with, which is what
 * lets the validation bar map a code to a sentence without a second table.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import {
  EDGE_ID_PATTERN,
  GRAPH_CONDITION_OPS,
  GRAPH_NODE_KINDS,
  NODE_ID_PATTERN,
  type GraphCondition,
  type GraphDefinition,
  type GraphEdge,
  type GraphNode,
  type GraphVariable,
} from '@/lib/agent/graph/types';
import type { GraphErrorCode } from '@/lib/agent/graph/errors';
import { unitsOf } from '@/lib/agent/text';

export interface GraphIssue {
  code: GraphErrorCode;
  /** Where the problem is: `nodes[2].instruction`, `edges[0].when.op`, `definition`, … */
  path: string;
  message: string;
}

export interface GraphStats {
  nodes: number;
  edges: number;
  /** Longest number of nodes on any path from the entry (1 for a single-node graph). */
  depth: number;
  /** The largest estimated envelope cost of any one node, in budget units. */
  maxUnits: number;
}

export type GraphValidation =
  | { ok: true; issues: []; stats: GraphStats }
  | { ok: false; issues: GraphIssue[]; stats: GraphStats };

const EMPTY_STATS: GraphStats = { nodes: 0, edges: 0, depth: 0, maxUnits: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function issue(code: GraphErrorCode, path: string, message: string): GraphIssue {
  return { code, path, message };
}

function fieldLengthIssue(
  value: unknown,
  path: string,
  field: string,
  min: number,
  max: number,
): GraphIssue | null {
  if (typeof value !== 'string') return issue('GRAPH_VALIDATION', path, `${field} must be text`);
  const length = [...value].length;
  if (length < min) return issue('GRAPH_VALIDATION', path, `${field} must not be empty`);
  if (length > max) {
    return issue('GRAPH_VALIDATION', path, `${field} is limited to ${max} characters`);
  }
  return null;
}

function numberInRange(value: unknown, path: string, field: string, min: number, max: number): GraphIssue | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return issue('GRAPH_VALIDATION', path, `${field} must be an integer`);
  }
  if (value < min || value > max) {
    return issue('GRAPH_VALIDATION', path, `${field} must be between ${min} and ${max}`);
  }
  return null;
}

/** V-GW-1 … V-GW-5: the node list itself. */
function checkNodes(nodes: unknown, issues: GraphIssue[]): GraphNode[] {
  if (!Array.isArray(nodes)) {
    issues.push(issue('GRAPH_VALIDATION', 'nodes', 'nodes must be a list'));
    return [];
  }
  if (nodes.length > GRAPH_LIMITS.nodesMax) {
    issues.push(
      issue('GRAPH_LIMIT_REACHED', 'nodes', `a graph may have at most ${GRAPH_LIMITS.nodesMax} nodes`),
    );
  }
  if (nodes.length < GRAPH_LIMITS.nodesMin) {
    issues.push(
      issue('GRAPH_VALIDATION', 'nodes', `a graph needs at least ${GRAPH_LIMITS.nodesMin} nodes`),
    );
  }
  const seen = new Set<string>();
  const out: GraphNode[] = [];
  nodes.forEach((raw, index) => {
    const path = `nodes[${index}]`;
    if (!isRecord(raw)) {
      issues.push(issue('GRAPH_VALIDATION', path, 'a node must be an object'));
      return;
    }
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!NODE_ID_PATTERN.test(id)) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.id`, 'node id must look like n_ + 8 hex digits'));
    } else if (seen.has(id)) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.id`, `duplicate node id ${id}`));
    }
    seen.add(id);
    if (!(GRAPH_NODE_KINDS as readonly unknown[]).includes(raw.kind)) {
      issues.push(
        issue('GRAPH_VALIDATION', `${path}.kind`, `kind must be one of ${GRAPH_NODE_KINDS.join(', ')}`),
      );
    }
    const fields: GraphIssue[] = [
      fieldLengthIssue(raw.title, `${path}.title`, 'title', 1, GRAPH_LIMITS.nodeTitleMax),
      fieldLengthIssue(raw.purpose, `${path}.purpose`, 'purpose', 1, GRAPH_LIMITS.purposeMax),
      fieldLengthIssue(raw.instruction, `${path}.instruction`, 'instruction', 1, GRAPH_LIMITS.instructionMax),
      fieldLengthIssue(raw.doneWhen, `${path}.doneWhen`, 'doneWhen', 1, GRAPH_LIMITS.doneWhenMax),
      numberInRange(
        raw.budgetUnits,
        `${path}.budgetUnits`,
        'budgetUnits',
        GRAPH_LIMITS.budgetUnitsMin,
        GRAPH_LIMITS.budgetUnitsMax,
      ),
      numberInRange(raw.maxVisits, `${path}.maxVisits`, 'maxVisits', GRAPH_LIMITS.maxVisitsMin, GRAPH_LIMITS.maxVisitsMax),
      numberInRange(
        raw.timeoutTurns,
        `${path}.timeoutTurns`,
        'timeoutTurns',
        GRAPH_LIMITS.timeoutTurnsMin,
        GRAPH_LIMITS.timeoutTurnsMax,
      ),
    ].filter((entry): entry is GraphIssue => entry !== null);
    issues.push(...fields);
    out.push(raw as unknown as GraphNode);
  });
  return out;
}

function validCondition(when: unknown, path: string, issues: GraphIssue[]): void {
  if (when === null || when === undefined) return;
  if (!isRecord(when)) {
    issues.push(issue('GRAPH_VALIDATION', path, 'when must be an object or null'));
    return;
  }
  const op = when.op;
  if (!(GRAPH_CONDITION_OPS as readonly unknown[]).includes(op)) {
    issues.push(issue('GRAPH_VALIDATION', `${path}.op`, `op must be one of ${GRAPH_CONDITION_OPS.join(', ')}`));
  }
  if (typeof when.left !== 'string' || when.left.length === 0) {
    issues.push(issue('GRAPH_VALIDATION', `${path}.left`, 'left must be a non-empty string'));
  }
  // `always` decides without comparing anything, so an empty `right` is correct for it - and
  // that is exactly the fallback edge a branch node is required to carry (V-GW-12). Requiring a
  // value there would make every legal fallback look invalid.
  if (op !== 'always' && (typeof when.right !== 'string' || when.right.length === 0)) {
    issues.push(issue('GRAPH_VALIDATION', `${path}.right`, 'right must be a non-empty string'));
  }
  if (when.right !== undefined && typeof when.right !== 'string') {
    issues.push(issue('GRAPH_VALIDATION', `${path}.right`, 'right must be a string'));
  }
}

/** V-GW-6 … V-GW-8: the edge list, its endpoints and its conditions. */
function checkEdges(edges: unknown, nodeIds: ReadonlySet<string>, issues: GraphIssue[]): GraphEdge[] {
  if (!Array.isArray(edges)) {
    issues.push(issue('GRAPH_VALIDATION', 'edges', 'edges must be a list'));
    return [];
  }
  if (edges.length > GRAPH_LIMITS.edgesMax) {
    issues.push(
      issue('GRAPH_LIMIT_REACHED', 'edges', `a graph may have at most ${GRAPH_LIMITS.edgesMax} edges`),
    );
  }
  const seen = new Set<string>();
  const out: GraphEdge[] = [];
  edges.forEach((raw, index) => {
    const path = `edges[${index}]`;
    if (!isRecord(raw)) {
      issues.push(issue('GRAPH_VALIDATION', path, 'an edge must be an object'));
      return;
    }
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!EDGE_ID_PATTERN.test(id)) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.id`, 'edge id must look like e_ + 8 hex digits'));
    } else if (seen.has(id)) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.id`, `duplicate edge id ${id}`));
    }
    seen.add(id);
    for (const key of ['from', 'to'] as const) {
      const value = raw[key];
      if (typeof value !== 'string' || !nodeIds.has(value)) {
        issues.push(issue('GRAPH_VALIDATION', `${path}.${key}`, `${key} must name an existing node`));
      }
    }
    if (raw.from === raw.to) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.to`, 'an edge may not point at its own node'));
    }
    const labelIssue = fieldLengthIssue(raw.label, `${path}.label`, 'label', 1, GRAPH_LIMITS.edgeLabelMax);
    if (labelIssue) issues.push(labelIssue);
    validCondition(raw.when, `${path}.when`, issues);
    out.push(raw as unknown as GraphEdge);
  });
  return out;
}

function checkVariables(variables: unknown, issues: GraphIssue[]): GraphVariable[] {
  if (variables === undefined || variables === null) return [];
  if (!Array.isArray(variables)) {
    issues.push(issue('GRAPH_VALIDATION', 'variables', 'variables must be a list'));
    return [];
  }
  if (variables.length > GRAPH_LIMITS.variablesMax) {
    issues.push(
      issue('GRAPH_LIMIT_REACHED', 'variables', `a graph may declare at most ${GRAPH_LIMITS.variablesMax} variables`),
    );
  }
  const seen = new Set<string>();
  variables.forEach((raw, index) => {
    const path = `variables[${index}]`;
    if (!isRecord(raw)) {
      issues.push(issue('GRAPH_VALIDATION', path, 'a variable must be an object'));
      return;
    }
    const nameIssue = fieldLengthIssue(raw.name, `${path}.name`, 'name', 1, GRAPH_LIMITS.variableNameMax);
    if (nameIssue) issues.push(nameIssue);
    else if (seen.has(raw.name as string)) {
      issues.push(issue('GRAPH_VALIDATION', `${path}.name`, 'variable names must be unique'));
    }
    if (typeof raw.name === 'string') seen.add(raw.name);
    const valueIssue = fieldLengthIssue(
      raw.value,
      `${path}.value`,
      'value',
      0,
      GRAPH_LIMITS.variableValueMax,
    );
    if (valueIssue) issues.push(valueIssue);
  });
  return variables as unknown as GraphVariable[];
}

/** V-GW-9 … V-GW-11: exactly one entry, at least one end, and the shapes each kind demands. */
function checkShape(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  entryNodeId: unknown,
  issues: GraphIssue[],
): void {
  const entries = nodes.filter((node) => node.kind === 'entry');
  const ends = nodes.filter((node) => node.kind === 'end');
  if (entries.length !== 1) {
    issues.push(issue('GRAPH_VALIDATION', 'nodes', 'a graph needs exactly one entry node'));
  } else if (typeof entryNodeId === 'string' && entries[0]?.id !== entryNodeId) {
    issues.push(issue('GRAPH_VALIDATION', 'entryNodeId', 'entryNodeId must name the entry node'));
  }
  if (ends.length === 0) {
    issues.push(issue('GRAPH_VALIDATION', 'nodes', 'a graph needs at least one end node'));
  }
  if (ends.length === nodes.length && nodes.length > 0) {
    issues.push(issue('GRAPH_VALIDATION', 'nodes', 'a graph cannot consist of end nodes only'));
  }
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge]);
  }
  for (const node of nodes) {
    const out = outgoing.get(node.id) ?? [];
    const into = incoming.get(node.id) ?? [];
    if (node.kind === 'entry') {
      if (into.length > 0) {
        issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'the entry node cannot have incoming edges'));
      }
      if (out.length !== 1) {
        issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'the entry node needs exactly one outgoing edge'));
      }
    }
    if (node.kind === 'end' && out.length > 0) {
      issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'an end node cannot have outgoing edges'));
    }
    if (node.kind === 'branch') checkBranch(node, out, issues);
    if (node.kind === 'approval') checkApproval(node, out, issues);
    if (node.kind === 'join' && into.length < 2) {
      issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'a join node needs at least two incoming edges'));
    }
    if (node.kind !== 'end' && node.kind !== 'entry' && out.length === 0) {
      issues.push(
        issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'every node but an end must continue somewhere'),
      );
    }
  }
}

/** V-GW-12: a branch must be decidable - at least two exits, one of them unconditional. */
function checkBranch(node: GraphNode, out: readonly GraphEdge[], issues: GraphIssue[]): void {
  if (out.length < 2) {
    issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'a branch node needs at least two outgoing edges'));
  }
  if (!out.some((edge) => edge.when !== null && edge.when.op === 'always')) {
    issues.push(
      issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'a branch node needs one edge with op="always" as its fallback'),
    );
  }
}

function checkApproval(node: GraphNode, out: readonly GraphEdge[], issues: GraphIssue[]): void {
  if (out.length !== 2) {
    issues.push(issue('GRAPH_VALIDATION', `nodes.${node.id}`, 'an approval node needs exactly two outgoing edges'));
  }
}

/**
 * One iterative DFS over every root, sharing a single colour map: the first grey successor
 * names a cycle, and the current path names the nodes on it.
 *
 * Two things are deliberate. It is **iterative** - the validator also runs on imported files, and
 * a deep recursion there is a crash rather than a finding. And the colour map is shared across
 * roots, so an unreachable cycle is found exactly once; restarting a fresh map per root could
 * both miss a cycle and recurse without bound.
 */
function findCycle(
  nodeIds: readonly string[],
  outgoing: ReadonlyMap<string, GraphEdge[]>,
): string[] | null {
  const state = new Map<string, 1 | 2>();
  const stack: { node: string; edges: readonly GraphEdge[]; index: number }[] = [];
  const path: string[] = [];
  for (const root of nodeIds) {
    if (state.has(root)) continue;
    state.set(root, 1);
    stack.push({ node: root, edges: outgoing.get(root) ?? [], index: 0 });
    path.push(root);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (!frame) break;
      if (frame.index >= frame.edges.length) {
        state.set(frame.node, 2);
        stack.pop();
        path.pop();
        continue;
      }
      const edge = frame.edges[frame.index];
      frame.index += 1;
      if (!edge) continue;
      const next = edge.to;
      const mark = state.get(next);
      if (mark === 1) {
        const from = path.indexOf(next);
        return from >= 0 ? [...path.slice(from), next] : [next, next];
      }
      if (mark === 2) continue;
      state.set(next, 1);
      path.push(next);
      stack.push({ node: next, edges: outgoing.get(next) ?? [], index: 0 });
    }
  }
  return null;
}

function reachableFrom(entryId: string, outgoing: ReadonlyMap<string, GraphEdge[]>): Set<string> {
  const seen = new Set<string>([entryId]);
  const queue = [entryId];
  while (queue.length > 0) {
    const node = queue.shift() as string;
    for (const edge of outgoing.get(node) ?? []) {
      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return seen;
}

/** Longest path from the entry, memoised; the graph is acyclic by the time this runs. */
function depthOf(entryId: string, outgoing: ReadonlyMap<string, GraphEdge[]>): number {
  const memo = new Map<string, number>();
  const visit = (node: string, guard: Set<string>): number => {
    const known = memo.get(node);
    if (known !== undefined) return known;
    if (guard.has(node)) return 1;
    guard.add(node);
    const edges = outgoing.get(node) ?? [];
    let deepest = 0;
    for (const edge of edges) deepest = Math.max(deepest, visit(edge.to, guard));
    guard.delete(node);
    const value = 1 + deepest;
    memo.set(node, value);
    return value;
  };
  return visit(entryId, new Set());
}

function estimatedNodeUnits(node: GraphNode): number {
  const head = 600;
  const body = [...(node.instruction ?? '')].slice(0, head).join('');
  return unitsOf(node.purpose ?? '') + unitsOf(node.doneWhen ?? '') + unitsOf(body);
}

/**
 * Validate a definition. Returns every issue it found (never throws), and the statistics the
 * console shows next to the validation bar (node count, edge count, longest path, worst node).
 */
export function validateGraph(input: unknown): GraphValidation {
  const issues: GraphIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [issue('GRAPH_VALIDATION', 'definition', 'the definition must be an object')], stats: EMPTY_STATS };
  }
  if (input.version !== 1) {
    issues.push(issue('GRAPH_VALIDATION', 'version', 'version must be 1'));
  }
  const nodes = checkNodes(input.nodes, issues);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = checkEdges(input.edges, nodeIds, issues);
  checkVariables(input.variables, issues);
  checkShape(nodes, edges, input.entryNodeId, issues);

  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of edges) outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  const entry = nodes.find((node) => node.kind === 'entry');
  const stats: GraphStats = {
    nodes: nodes.length,
    edges: edges.length,
    depth: 0,
    maxUnits: nodes.reduce((worst, node) => Math.max(worst, estimatedNodeUnits(node)), 0),
  };
  if (entry) {
    const cycle = findCycle(
      nodes.map((node) => node.id),
      outgoing,
    );
    if (cycle) {
      issues.push(
        issue('GRAPH_CYCLE', 'edges', `the graph contains a cycle: ${cycle.join(' -> ')}`),
      );
    } else {
      stats.depth = depthOf(entry.id, outgoing);
    }
    const reachable = reachableFrom(entry.id, outgoing);
    for (const node of nodes) {
      if (reachable.has(node.id)) continue;
      issues.push(
        issue('GRAPH_UNREACHABLE_NODE', `nodes.${node.id}`, `node ${node.id} is not reachable from the entry`),
      );
    }
  }
  return issues.length === 0 ? { ok: true, issues: [], stats } : { ok: false, issues, stats };
}

/** Convenience for the console's live bar: the codes, de-duplicated, in report order. */
export function issueCodes(validation: GraphValidation): GraphErrorCode[] {
  return [...new Set(validation.issues.map((entry) => entry.code))];
}

export type { GraphCondition };
export type { GraphDefinition };
