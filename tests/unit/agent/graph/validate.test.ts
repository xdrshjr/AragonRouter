import { describe, expect, it } from 'vitest';
import { validateGraph } from '@/lib/agent/graph/validate';
import type { GraphDefinition, GraphEdge, GraphNode } from '@/lib/agent/graph/types';

/**
 * V-GW-1 … V-GW-14 (AC-GW-01 … AC-GW-04).
 *
 * The validator is a pure function, so these assertions need no database and no environment:
 * that is the point of keeping it pure (spec GW §2.2).
 */

let counter = 0;

function nodeId(): string {
  counter += 1;
  return `n_${counter.toString(16).padStart(8, '0')}`;
}

function node(kind: GraphNode['kind'], patch: Partial<GraphNode> = {}): GraphNode {
  return {
    id: nodeId(),
    kind,
    title: `${kind} title`,
    purpose: 'do one thing',
    instruction: 'do it carefully',
    doneWhen: 'it is done',
    budgetUnits: 400,
    maxVisits: 2,
    timeoutTurns: 3,
    ...patch,
  };
}

function edge(from: GraphNode, to: GraphNode, patch: Partial<GraphEdge> = {}): GraphEdge {
  return {
    id: `e_${(counter += 1).toString(16).padStart(8, '0')}`,
    from: from.id,
    to: to.id,
    label: 'then',
    when: null,
    ...patch,
  };
}

/** entry → step → end, the smallest legal graph. */
function minimal(): { definition: GraphDefinition; entry: GraphNode; step: GraphNode; end: GraphNode } {
  const entry = node('entry');
  const step = node('step');
  const end = node('end');
  return {
    entry,
    step,
    end,
    definition: {
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, step, end],
      edges: [edge(entry, step), edge(step, end)],
      variables: [],
    },
  };
}

describe('validateGraph (AC-GW-01)', () => {
  it('accepts a three-node graph and reports its stats', () => {
    const { definition } = minimal();
    const result = validateGraph(definition);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.stats).toMatchObject({ nodes: 3, edges: 2, depth: 3 });
    expect(result.stats.maxUnits).toBeGreaterThan(0);
  });

  it('rejects a graph with no entry', () => {
    const entry = node('step');
    const step = node('step');
    const end = node('end');
    const result = validateGraph({
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, step, end],
      edges: [edge(entry, step), edge(step, end)],
      variables: [],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('GRAPH_VALIDATION');
  });

  it('rejects two entry nodes', () => {
    const one = node('entry');
    const two = node('entry');
    const end = node('end');
    const result = validateGraph({
      version: 1,
      entryNodeId: one.id,
      nodes: [one, two, end],
      edges: [edge(one, end), edge(two, end)],
      variables: [],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('exactly one entry'))).toBe(true);
  });

  it('rejects a graph with no end node', () => {
    const entry = node('entry');
    const step = node('step');
    const tail = node('step');
    const result = validateGraph({
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, step, tail],
      edges: [edge(entry, step), edge(step, tail)],
      variables: [],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('end node'))).toBe(true);
  });
});

describe('validateGraph (AC-GW-02)', () => {
  it('reports a cycle with the node ids on it, in a stable order', () => {
    const entry = node('entry');
    const a = node('step');
    const b = node('step');
    const end = node('end');
    const definition: GraphDefinition = {
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, a, b, end],
      // entry → a → b → a and a → end, so the cycle is a → b → a.
      edges: [edge(entry, a), edge(a, b), edge(b, a), edge(a, end)],
      variables: [],
    };
    const first = validateGraph(definition);
    expect(first.ok).toBe(false);
    const cycleIssue = first.issues.find((issue) => issue.code === 'GRAPH_CYCLE');
    expect(cycleIssue).toBeDefined();
    expect(cycleIssue?.message).toContain(a.id);
    expect(cycleIssue?.message).toContain(b.id);
    // Same input, same message: the walk is deterministic, which is what AC-GW-02 asks for.
    expect(validateGraph(definition).issues.find((issue) => issue.code === 'GRAPH_CYCLE')?.message).toBe(
      cycleIssue?.message,
    );
  });
});

describe('validateGraph (AC-GW-03)', () => {
  it('reports an unreachable node', () => {
    const { definition, entry, step, end } = minimal();
    const orphan = node('step');
    const result = validateGraph({
      ...definition,
      nodes: [...definition.nodes, orphan],
      edges: [...definition.edges, edge(orphan, end), edge(step, end)].slice(0, 3),
    });
    expect(result.ok).toBe(false);
    const unreachable = result.issues.find((issue) => issue.code === 'GRAPH_UNREACHABLE_NODE');
    expect(unreachable?.path).toContain(orphan.id);
    expect(entry.id).not.toBe(orphan.id);
  });

  it('refuses more than 32 nodes with GRAPH_LIMIT_REACHED', () => {
    const entry = node('entry');
    const end = node('end');
    const steps = Array.from({ length: 31 }, () => node('step'));
    const nodes = [entry, ...steps, end];
    const edges = [
      edge(entry, steps[0] as GraphNode),
      ...steps.slice(0, -1).map((current, index) => edge(current, steps[index + 1] as GraphNode)),
      edge(steps[steps.length - 1] as GraphNode, end),
    ];
    const result = validateGraph({ version: 1, entryNodeId: entry.id, nodes, edges, variables: [] });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('GRAPH_LIMIT_REACHED');
  });
});

describe('validateGraph (AC-GW-04)', () => {
  it('rejects a branch whose exits are all conditional (no fallback)', () => {
    const entry = node('entry');
    const branch = node('branch');
    const a = node('step');
    const b = node('step');
    const end = node('end');
    const result = validateGraph({
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, branch, a, b, end],
      edges: [
        edge(entry, branch),
        edge(branch, a, { when: { op: 'contains', left: 'last.user', right: 'yes' } }),
        edge(branch, b, { when: { op: 'contains', left: 'last.user', right: 'no' } }),
        edge(a, end),
        edge(b, end),
      ],
      variables: [],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('always'))).toBe(true);
  });

  it('accepts the same branch once one edge is the fallback', () => {
    const entry = node('entry');
    const branch = node('branch');
    const a = node('step');
    const b = node('step');
    const end = node('end');
    const result = validateGraph({
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, branch, a, b, end],
      edges: [
        edge(entry, branch),
        edge(branch, a, { when: { op: 'contains', left: 'last.user', right: 'yes' } }),
        edge(branch, b, { when: { op: 'always', left: 'step.outcome', right: '' } }),
        edge(a, end),
        edge(b, end),
      ],
      variables: [],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects an approval node without exactly two exits', () => {
    const entry = node('entry');
    const approval = node('approval');
    const end = node('end');
    const result = validateGraph({
      version: 1,
      entryNodeId: entry.id,
      nodes: [entry, approval, end],
      edges: [edge(entry, approval), edge(approval, end)],
      variables: [],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('two outgoing'))).toBe(true);
  });
});
