import { describe, expect, it } from 'vitest';
import { compileNode, instructionHead, renderGraphLine } from '@/lib/agent/graph/compile';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { unitsOf } from '@/lib/agent/text';
import type { GraphDefinition, GraphNode } from '@/lib/agent/graph/types';

/**
 * AC-GW-05 and AC-GW-35: one node, never the graph; and the budget numbers must let a
 * 1200-character Chinese instruction survive in the *full* form.
 *
 * AC-GW-35 exists because v1 of the design had `graphUnits = 700`, which is about 350 Chinese
 * characters - so every graph segment would have degraded and then been dropped, and the feature
 * would have shipped doing nothing at all.
 */

const CHINESE = '核对事实';

function node(index: number, instruction: string): GraphNode {
  return {
    id: `n_${index.toString(16).padStart(8, '0')}`,
    kind: index === 1 ? 'entry' : 'step',
    title: `第${index}步`,
    purpose: CHINESE,
    instruction,
    doneWhen: '每条断言都有出处',
    budgetUnits: 800,
    maxVisits: 2,
    timeoutTurns: 3,
  };
}

/** A graph big enough that "the whole thing in one envelope" would obviously not fit. */
function graphOf(count: number, instruction: string): GraphDefinition {
  const nodes = Array.from({ length: count }, (_, index) => node(index + 1, instruction));
  const edges = nodes.slice(0, -1).map((current, index) => ({
    id: `e_${(index + 1).toString(16).padStart(8, '0')}`,
    from: current.id,
    to: (nodes[index + 1] as GraphNode).id,
    label: '然后',
    when: null,
  }));
  return { version: 1, entryNodeId: (nodes[0] as GraphNode).id, nodes, edges, variables: [] };
}

describe('compileNode (AC-GW-05)', () => {
  it('emits the current node only, and stays inside the sub-pool', () => {
    const definition = graphOf(8, '检查这一节的事实');
    const compiled = compileNode(
      {
        definition,
        workflowTitle: '发布前复核',
        nodeId: (definition.nodes[2] as GraphNode).id,
        runId: 'r_3f9c1b2a',
        stepIndex: 3,
        stepTotal: 8,
      },
      { graphUnits: GRAPH_LIMITS.graphUnits },
    );
    expect(compiled.form).toBe('full');
    expect(compiled.line?.nodeId).toBe((definition.nodes[2] as GraphNode).id);
    const text = renderGraphLine(compiled.line as NonNullable<typeof compiled.line>);
    expect(text).toContain('step="3/8"');
    // The other seven nodes are absent: the envelope carries one node, not the graph.
    expect(text).not.toContain((definition.nodes[7] as GraphNode).title);
    expect(compiled.units).toBe(unitsOf(text));
    expect(compiled.units).toBeLessThanOrEqual(GRAPH_LIMITS.graphUnits);
  });

  it('drops the segment entirely when the pool is below the compact form', () => {
    const definition = graphOf(3, '检查');
    const compiled = compileNode(
      {
        definition,
        workflowTitle: 'W',
        nodeId: (definition.nodes[0] as GraphNode).id,
        runId: 'r_1',
        stepIndex: 1,
        stepTotal: 3,
      },
      { graphUnits: GRAPH_LIMITS.compactUnits - 1 },
    );
    expect(compiled.line).toBeNull();
    expect(compiled.reason).toBe('budget');
  });

  it('truncates the instruction head at the documented ceiling', () => {
    const long = '字'.repeat(1500);
    const head = instructionHead(long);
    expect([...head]).toHaveLength(GRAPH_LIMITS.instructionChars);
    expect(head.endsWith('…')).toBe(true);
  });
});

describe('compileNode (AC-GW-35, the budget reverse check)', () => {
  const definition = graphOf(8, '字'.repeat(GRAPH_LIMITS.instructionMax));
  const input = {
    definition,
    workflowTitle: '发布前复核',
    nodeId: (definition.nodes[0] as GraphNode).id,
    runId: 'r_abcdef01',
    stepIndex: 1,
    stepTotal: 8,
  };

  it('keeps an 8-node graph with 1200-character Chinese instructions in the full form', () => {
    const compiled = compileNode(input, { graphUnits: 1600 });
    expect(compiled.form).toBe('full');
    expect(compiled.units).toBeLessThanOrEqual(1600);
    // The v1 constant would have failed here, which is the whole point of AC-GW-35.
    expect(compiled.units).toBeGreaterThan(700);
  });

  it('falls back to the compact form at 519 units', () => {
    const compiled = compileNode(input, { graphUnits: 519 });
    expect(compiled.form).toBe('compact');
    expect(compiled.line?.instruction).toBe('');
    expect(compiled.units).toBeLessThanOrEqual(GRAPH_LIMITS.compactUnits);
  });

  it('drops the segment at 319 units', () => {
    const compiled = compileNode(input, { graphUnits: 319 });
    expect(compiled.line).toBeNull();
    expect(compiled.form).toBeNull();
    expect(compiled.reason).toBe('budget');
  });
});
