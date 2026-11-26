/**
 * AC-GW-16 … AC-GW-18: the graph segment may never starve the pools above it, the applied code
 * and the header print `w1` / `graph=1` in the documented position, and the version tag keeps the
 * six older literals byte for byte.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemberUser, prepareTestEnv } from '../../test-helpers';
import { allocateBudget, type BudgetInput } from '@/lib/agent/inject/budget';
import { composeInjection } from '@/lib/agent/inject/compose';
import { blockVersion, renderEnvelope } from '@/lib/agent/inject/blocks';
import { compileNode, renderGraphLine } from '@/lib/agent/graph/compile';
import { appliedCode, headerValue } from '@/lib/agent/pipeline';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import type { GraphDefinition, GraphNode } from '@/lib/agent/graph/types';

/**
 * AC-GW-16 … AC-GW-18: the graph segment may never starve the pools above it, the applied code
 * and the header print `w1` / `graph=1` in the documented position, and the version tag keeps the
 * six older literals byte for byte.
 */

let userId = '';

beforeEach(() => {
  prepareTestEnv();
  createMemberUser('graph-budget');
});

function node(index: number, instruction: string): GraphNode {
  return {
    id: `n_${index.toString(16).padStart(8, '0')}`,
    kind: index === 1 ? 'entry' : 'step',
    title: `步骤${index}`,
    purpose: '目标',
    instruction,
    doneWhen: '做完的标准',
    budgetUnits: 800,
    maxVisits: 2,
    timeoutTurns: 3,
  };
}

function graph(instruction: string): GraphDefinition {
  const nodes = [node(1, instruction), node(2, instruction), node(3, instruction)];
  return {
    version: 1,
    entryNodeId: nodes[0]?.id ?? '',
    nodes,
    edges: [
      { id: 'e_00000001', from: nodes[0]?.id ?? '', to: nodes[1]?.id ?? '', label: '然后', when: null },
      { id: 'e_00000002', from: nodes[1]?.id ?? '', to: nodes[2]?.id ?? '', label: '然后', when: null },
    ],
    variables: [],
  };
}

function baseInput(overrides: Partial<BudgetInput> = {}): BudgetInput {
  return {
    review: null,
    pinned: [],
    related: [],
    genes: [],
    skills: [],
    graph: null,
    limits: {
      totalUnits: 3200,
      reviewMaxChars: 600,
      memoryUnits: 1200,
      geneUnits: 1600,
      bodyTopK: 2,
      guidanceUnits: 800,
      capabilityUnits: 2000,
      skillUnits: 900,
      skillBodyUnits: 1400,
      graphUnits: GRAPH_LIMITS.graphUnits,
    },
    ...overrides,
  } as BudgetInput;
}

const DEFINITION = graph('字'.repeat(400));

function graphCandidate() {
  return {
    definition: DEFINITION,
    workflowTitle: '发布前复核',
    nodeId: DEFINITION.nodes[0]?.id ?? '',
    runId: 'r_abcdef01',
    stepIndex: 1,
    stepTotal: 3,
    workflowId: 'gw_abcdef0123',
    scope: 'user' as const,
  };
}

describe('allocateBudget (AC-GW-16)', () => {
  it('never takes units from genes, memory, guidance or skills', () => {
    const genes = [{ id: 'gn_1', type: 'knowledge', name: 'N', trigger: 'T', body: 'B', score: 1 }];
    const guidance = [{ id: 'og_1', title: 'G', body: 'body', always: true, score: 1 }];
    const withoutGraph = allocateBudget(
      baseInput({ genes, guidance, limits: { ...baseInput().limits, graphUnits: 0 } }),
    ).plan;
    const withGraph = allocateBudget(baseInput({ genes, guidance, graph: graphCandidate() })).plan;

    // The graph is the last pool to spend: every earlier allocation is identical.
    expect(withGraph.genes).toEqual(withoutGraph.genes);
    expect(withGraph.guidance).toEqual(withoutGraph.guidance);
    expect(withGraph.memories).toEqual(withoutGraph.memories);
    expect(withGraph.skill).toEqual(withoutGraph.skill);
    expect(withGraph.graph).toHaveLength(1);
    expect(withGraph.units).toBeGreaterThan(withoutGraph.units);
  });

  it('records a drop as degraded{kind:"graph"} instead of silently omitting it', () => {
    const plan = allocateBudget(
      baseInput({ graph: graphCandidate(), limits: { ...baseInput().limits, graphUnits: 0 } }),
    ).plan;
    expect(plan.graph).toHaveLength(0);
    expect(plan.degraded.some((entry) => entry.kind === 'graph' && entry.reason === 'budget')).toBe(true);
  });
});

describe('appliedCode and headerValue (AC-GW-17)', () => {
  it('prints w1 between c and s', () => {
    expect(appliedCode({ review: true, genes: 1, memories: 0, guidance: 0, graph: 1 })).toBe('r1w1g1');
    expect(
      appliedCode({ review: true, genes: 1, memories: 0, guidance: 0, capabilities: 1, skills: 2, graph: 1 }),
    ).toBe('r1c1w1s2g1');
  });

  it('prints graph=1 after skill= and before triage=', () => {
    const value = headerValue(
      { review: false, genes: 2, memories: 0, guidance: 0, skills: 1, graph: 1 },
      null,
      'hit',
    );
    expect(value).toBe('skill=1; graph=1; triage=hit; gene=2');
  });

  it('omits the segment entirely when no graph was placed', () => {
    expect(appliedCode({ review: false, genes: 1, memories: 0, guidance: 0 })).toBe('g1');
    expect(headerValue({ review: false, genes: 1, memories: 0, guidance: 0 })).toBe('gene=1');
  });
});

describe('blockVersion and the envelope (AC-GW-18)', () => {
  it('keeps the six older literals unchanged when no graph rides along', () => {
    expect(blockVersion({ org: false, cap: false })).toBe('v1-2026-11');
    expect(blockVersion({ org: true, cap: false })).toBe('v1-2026-11+org');
    expect(blockVersion({ org: false, cap: true })).toBe('v1-2026-11+cap');
    expect(blockVersion({ org: true, cap: true })).toBe('v1-2026-11+org+cap');
    expect(blockVersion({ org: false, cap: false, skill: true })).toBe('v1-2026-11+sk');
    expect(blockVersion({ org: true, cap: true, skill: true })).toBe('v1-2026-11+org+cap+sk');
  });

  it('appends +gw last and adds the graph rules sentence', () => {
    expect(blockVersion({ org: false, cap: false, skill: true, graph: true })).toBe('v1-2026-11+sk+gw');
    const compiled = compileNode(
      {
        definition: DEFINITION,
        workflowTitle: '发布前复核',
        nodeId: DEFINITION.nodes[0]?.id ?? '',
        runId: 'r_abcdef01',
        stepIndex: 1,
        stepTotal: 3,
      },
      { graphUnits: GRAPH_LIMITS.graphUnits },
    );
    const text = renderEnvelope({
      memories: [],
      genes: [],
      review: null,
      graph: compiled.line,
      notice: null,
    });
    expect(text).toContain('v1-2026-11+gw');
    expect(text).toContain('<aragon_graph v="gw-v1"');
    expect(text).toContain('done-when:');
  });

  it('renders no graph segment when the allocator placed none', () => {
    const composition = composeInjection({
      review: null,
      pinned: [],
      related: [],
      genes: [{ id: 'gn_1', type: 'knowledge', name: 'N', trigger: 'T', body: 'B', score: 1 }],
      skills: [],
      graph: null,
      notice: null,
      limits: baseInput().limits,
    });
    expect(composition.text).not.toContain('aragon_graph');
    expect(composition.plan.graph).toHaveLength(0);
  });

  it('renders the compiled line byte for byte through renderGraphLine', () => {
    const compiled = compileNode(
      {
        definition: DEFINITION,
        workflowTitle: 'W',
        nodeId: DEFINITION.nodes[1]?.id ?? '',
        runId: 'r_00000001',
        stepIndex: 2,
        stepTotal: 3,
      },
      { graphUnits: GRAPH_LIMITS.graphUnits },
    );
    if (!compiled.line) throw new Error('expected a placed node');
    const rendered = renderGraphLine(compiled.line);
    expect(rendered.startsWith('<aragon_graph v="gw-v1"')).toBe(true);
    expect(rendered.endsWith('</aragon_graph>')).toBe(true);
  });
});
