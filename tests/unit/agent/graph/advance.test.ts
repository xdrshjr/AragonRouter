/**
 * AC-GW-20, AC-GW-22, AC-GW-23, AC-GW-24 and AC-GW-36: the run state machine.
 *
 * AC-GW-36 is the one that matters most in production: a run stuck in `active` used to make its
 * own graph un-runnable forever, because the partial unique index refused the new row and the
 * fail-open discipline swallowed the error. `claimRun` converges first, then inserts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { createMemberUser, prepareTestEnv } from '../../test-helpers';
import { createGraph, requireMemberGraph } from '@/lib/agent/graph/crud';
import {
  advanceNode,
  claimRun,
  findLiveRun,
  getRun,
  reportStepOutcome,
  convergeLive,
} from '@/lib/agent/graph/runner';
import { advanceRun, evalCondition, resolveEdge } from '@/lib/agent/graph/advance';
import { countRunEvents } from '@/lib/agent/graph/events';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import type { GraphDefinition } from '@/lib/agent/graph/types';

let userId = '';

beforeEach(() => {
  prepareTestEnv();
  userId = createMemberUser('graph-runner').id;
});

function definition(): GraphDefinition {
  return {
    version: 1,
    entryNodeId: 'n_00000001',
    nodes: [
      { id: 'n_00000001', kind: 'entry', title: 'Start', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 1, timeoutTurns: 2 },
      { id: 'n_00000002', kind: 'step', title: 'Middle', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 3, timeoutTurns: 5 },
      { id: 'n_00000003', kind: 'end', title: 'End', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 1, timeoutTurns: 1 },
    ],
    edges: [
      { id: 'e_00000001', from: 'n_00000001', to: 'n_00000002', label: 'then', when: null },
      { id: 'e_00000002', from: 'n_00000002', to: 'n_00000003', label: 'then', when: null },
    ],
    variables: [],
  };
}

function claimInput(workflowId: string, revision: number, conversationKey = 'conv-1') {
  return {
    workflowId,
    workflowRevision: revision,
    definition: definition(),
    conversationKey,
    userId,
    apiKeyId: null,
    modelKey: 'claude-3',
    entryNodeId: 'n_00000001',
  };
}

describe('claimRun takeover (AC-GW-36)', () => {
  it('converges a zombie active run and inserts the new one', () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Takeover', definition: definition() });
    const first = claimRun(claimInput(graph.id, graph.revision));
    expect(first?.status).toBe('active');

    // The client never reported anything, so the run sits in `active`: this is the exact state
    // that used to block the graph forever.
    const stale = getRun(first?.id ?? '');
    expect(stale?.status).toBe('active');

    const second = claimRun(claimInput(graph.id, graph.revision));
    expect(second).not.toBeNull();
    expect(second?.id).not.toBe(first?.id);

    const old = getRun(first?.id ?? '');
    expect(old?.status).toBe('abandoned');
    expect(old?.endReason).toBe('superseded');

    // Exactly one live run remains, which is what the partial unique index enforces.
    const live = findLiveRun('conv-1', graph.id);
    expect(live?.id).toBe(second?.id);
    expect(countRunEvents(first?.id ?? '', 'abandoned')).toBeGreaterThanOrEqual(1);
  });

  it('never throws when the same graph is claimed twice in the same conversation', () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Twice', definition: definition() });
    expect(() => {
      claimRun(claimInput(graph.id, graph.revision));
      claimRun(claimInput(graph.id, graph.revision));
      claimRun(claimInput(graph.id, graph.revision));
    }).not.toThrow();
    const rows = queryOne<{ n: number }>(
      "SELECT count(*) AS n FROM graph_runs WHERE workflow_id = ? AND status IN ('pending','active')",
      [graph.id],
    );
    expect(Number(rows?.n)).toBe(1);
  });

  it('keeps two different conversations independent', () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Two convs', definition: definition() });
    const a = claimRun(claimInput(graph.id, graph.revision, 'conv-a'));
    const b = claimRun(claimInput(graph.id, graph.revision, 'conv-b'));
    expect(a?.status).toBe('active');
    expect(b?.status).toBe('active');
    expect(getRun(a?.id ?? '')?.status).toBe('active');
  });
});

describe('conditional advance (AC-GW-20 / AC-GW-22)', () => {
  it('moves the run only once when two reports race', () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Race', definition: definition() });
    const run = claimRun(claimInput(graph.id, graph.revision));
    const runId = run?.id ?? '';
    const first = advanceNode(runId, 'n_00000001', 'n_00000002');
    const second = advanceNode(runId, 'n_00000001', 'n_00000002');
    expect(first).toBe(1);
    expect(second).toBe(0);
    expect(getRun(runId)?.stepsDone).toBe(1);
  });

  it('advances at most one node per turn even when the client says "three done"', async () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'One step', definition: definition() });
    const run = claimRun(claimInput(graph.id, graph.revision));
    const workflow = requireMemberGraph(userId, graph.id);
    const result = await advanceRun({
      runId: run?.id ?? '',
      workflow,
      outcome: 'ok',
      lastUser: 'done',
    });
    expect(result.status).toBe('advanced');
    expect(getRun(run?.id ?? '')?.stepsDone).toBe(1);
    expect(getRun(run?.id ?? '')?.currentNodeId).toBe('n_00000002');
  });

  it('closes the run when it reaches an end node', async () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Finish', definition: definition() });
    const run = claimRun(claimInput(graph.id, graph.revision));
    const workflow = requireMemberGraph(userId, graph.id);
    await advanceRun({ runId: run?.id ?? '', workflow, outcome: 'ok', lastUser: 'a' });
    const second = await advanceRun({ runId: run?.id ?? '', workflow, outcome: 'ok', lastUser: 'b' });
    expect(second.status).toBe('advanced');
    if (second.status === 'advanced') expect(second.completed).toBe(true);
    const finished = getRun(run?.id ?? '');
    expect(finished?.status).toBe('completed');
  });
});

describe('hard cap (AC-GW-24)', () => {
  it('abandons a run at maxTurnsPerRun and records run_capped', async () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Capped', definition: definition() });
    const run = claimRun(claimInput(graph.id, graph.revision));
    const runId = run?.id ?? '';
    // Push the counter to the ceiling: the next advance must stop the run, not move it.
    execute('UPDATE graph_runs SET steps_done = ? WHERE id = ?', [GRAPH_LIMITS.maxTurnsPerRun, runId]);
    const workflow = requireMemberGraph(userId, graph.id);
    const result = await advanceRun({ runId, workflow, outcome: 'ok', lastUser: 'x' });
    expect(result).toMatchObject({ status: 'finished', reason: 'capped' });
    const finished = getRun(runId);
    expect(finished?.status).toBe('abandoned');
    expect(finished?.endReason).toBe('capped');
    expect(countRunEvents(runId, 'run_capped')).toBe(1);
  });
});

describe('step reports (AC-GW-27)', () => {
  it('records the same (run, node, outcome) once', () => {
    const graph = createGraph({ userId, isAdmin: false, actor: 'owner', scope: 'user' }, { name: 'Idem', definition: definition() });
    const run = claimRun(claimInput(graph.id, graph.revision));
    const runId = run?.id ?? '';
    reportStepOutcome({ runId, nodeId: 'n_00000001', outcome: 'ok', reportedBy: 'client' });
    reportStepOutcome({ runId, nodeId: 'n_00000001', outcome: 'ok', reportedBy: 'client' });
    reportStepOutcome({ runId, nodeId: 'n_00000001', outcome: 'ok', reportedBy: 'client' });
    const rows = queryOne<{ n: number }>('SELECT count(*) AS n FROM graph_run_steps WHERE run_id = ?', [runId]);
    expect(Number(rows?.n)).toBe(1);
  });
});

describe('deterministic edge evaluation', () => {
  const context = { lastUser: 'yes please', stepOutcome: 'ok' as const, vars: { env: 'prod' } };

  it('decides every operator without a model', () => {
    expect(evalCondition(null, context)).toBe(true);
    expect(evalCondition({ op: 'always', left: '', right: '' }, context)).toBe(true);
    expect(evalCondition({ op: 'contains', left: 'last.user', right: 'yes' }, context)).toBe(true);
    expect(evalCondition({ op: 'eq', left: 'step.outcome', right: 'ok' }, context)).toBe(true);
    expect(evalCondition({ op: 'in', left: 'vars.env', right: 'dev,prod' }, context)).toBe(true);
    expect(evalCondition({ op: 'gt', left: 'vars.env', right: '0' }, context)).toBe(false);
    // `judge` is the only one that cannot be decided here, and it answers "no" rather than throwing.
    expect(evalCondition({ op: 'judge', left: 'last.user', right: '' }, context)).toBe(false);
  });

  it('uses the always edge as the fallback, never as the first choice', async () => {
    const definitionWithBranch: GraphDefinition = {
      ...definition(),
      nodes: [
        ...definition().nodes,
        { id: 'n_00000004', kind: 'step', title: 'Other', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 1, timeoutTurns: 1 },
      ],
      edges: [
        { id: 'e_00000001', from: 'n_00000001', to: 'n_00000002', label: 'first', when: { op: 'always', left: '', right: '' } },
        { id: 'e_00000003', from: 'n_00000001', to: 'n_00000004', label: 'match', when: { op: 'contains', left: 'last.user', right: 'yes' } },
        { id: 'e_00000002', from: 'n_00000002', to: 'n_00000003', label: 'then', when: null },
      ],
    };
    const decision = await resolveEdge(definitionWithBranch, 'n_00000001', {
      lastUser: 'yes please',
      stepOutcome: 'ok',
      vars: {},
    });
    expect(decision.to).toBe('n_00000004');
  });
});

describe('convergeLive', () => {
  it('is a no-op when nothing is live', () => {
    expect(convergeLive('missing', 'gw_missing')).toBe(0);
  });
});
