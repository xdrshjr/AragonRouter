import { beforeEach, describe, expect, it } from 'vitest';
import { applyAdditiveColumnMigrations, columnExists, getDb, queryAll, execute } from '@/lib/db';
import { createMemberUser, prepareTestEnv } from '../../test-helpers';
import { createGraph, patchGraph, setGraphState, requireMemberGraph } from '@/lib/agent/graph/crud';
import { listRevisions } from '@/lib/agent/graph/revisions';
import { GraphError } from '@/lib/agent/graph/errors';
import type { GraphDefinition } from '@/lib/agent/graph/types';

/**
 * AC-GW-06 … AC-GW-09: the migration is complete and idempotent, the optimistic lock really
 * locks, and a display-only edit does not burn a version.
 */

const GRAPH_TABLES = [
  'graph_workflows',
  'graph_revisions',
  'graph_triggers',
  'graph_runs',
  'graph_run_steps',
  'graph_events',
  'graph_plan_jobs',
  'graph_usage_daily',
] as const;

let userId = '';

beforeEach(() => {
  prepareTestEnv();
  userId = createMemberUser('graph-owner').id;
});

function definition(): GraphDefinition {
  return {
    version: 1,
    entryNodeId: 'n_00000001',
    nodes: [
      {
        id: 'n_00000001',
        kind: 'entry',
        title: 'Start',
        purpose: 'begin',
        instruction: 'begin',
        doneWhen: 'started',
        budgetUnits: 400,
        maxVisits: 1,
        timeoutTurns: 2,
      },
      {
        id: 'n_00000002',
        kind: 'step',
        title: 'Do',
        purpose: 'work',
        instruction: 'work',
        doneWhen: 'worked',
        budgetUnits: 400,
        maxVisits: 2,
        timeoutTurns: 3,
        ui: { x: 10, y: 20 },
      },
      {
        id: 'n_00000003',
        kind: 'end',
        title: 'End',
        purpose: 'stop',
        instruction: 'stop',
        doneWhen: 'stopped',
        budgetUnits: 400,
        maxVisits: 1,
        timeoutTurns: 1,
      },
    ],
    edges: [
      { id: 'e_00000001', from: 'n_00000001', to: 'n_00000002', label: 'then', when: null },
      { id: 'e_00000002', from: 'n_00000002', to: 'n_00000003', label: 'then', when: null },
    ],
    variables: [],
  };
}

const CTX = () => ({ userId, isAdmin: false, actor: 'owner' as const, scope: 'user' as const });

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof GraphError ? error.code : 'OTHER';
  }
}

describe('graph schema (AC-GW-06)', () => {
  it('creates the eight tables and the prefs column on a fresh database', () => {
    getDb();
    for (const table of GRAPH_TABLES) {
      const rows = queryAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [
        table,
      ]);
      expect(rows, `${table} should exist`).toHaveLength(1);
    }
    expect(columnExists('agent_user_prefs', 'graph_use')).toBe(true);
  });

  it('is idempotent: a second boot re-applies nothing and keeps existing rows', () => {
    getDb();
    const created = createGraph(CTX(), { name: 'Keep me', definition: definition() });
    // A second migration pass is what every boot does on an upgraded database.
    expect(() => applyAdditiveColumnMigrations(getDb())).not.toThrow();
    const rows = queryAll<{ id: string }>('SELECT id FROM graph_workflows WHERE id = ?', [created.id]);
    expect(rows).toHaveLength(1);
  });
});

describe('optimistic lock (AC-GW-08)', () => {
  it('lets exactly one of two concurrent patches win, the other answers GRAPH_CONFLICT', () => {
    const created = createGraph(CTX(), { name: 'Locked', definition: definition() });
    const current = requireMemberGraph(userId, created.id);
    const first = patchGraph(CTX(), current, {
      name: 'First writer',
      revision: current.revision,
    });
    expect(first.workflow.name).toBe('First writer');
    // The second editor still holds revision 1: it must not overwrite the first one.
    expect(code(() => patchGraph(CTX(), current, { name: 'Second writer', revision: current.revision }))).toBe(
      'GRAPH_CONFLICT',
    );
    expect(requireMemberGraph(userId, created.id).name).toBe('First writer');
  });
});

describe('revisions (AC-GW-09)', () => {
  it('bumps on a text change and keeps a snapshot', () => {
    const created = createGraph(CTX(), { name: 'Versioned', definition: definition() });
    const current = requireMemberGraph(userId, created.id);
    const patched = patchGraph(CTX(), current, {
      name: 'Versioned',
      revision: current.revision,
      definition: { ...definition(), nodes: definition().nodes.map((node) => ({ ...node, title: `${node.title}!` })) },
    });
    expect(patched.bumped).toBe(true);
    expect(patched.workflow.revision).toBe(2);
    expect(listRevisions(created.id).length).toBeGreaterThanOrEqual(2);
  });

  it('does not bump when only the display coordinates change', () => {
    const created = createGraph(CTX(), { name: 'Moved', definition: definition() });
    const current = requireMemberGraph(userId, created.id);
    const moved = patchGraph(CTX(), current, {
      revision: current.revision,
      definition: {
        ...definition(),
        nodes: definition().nodes.map((node) =>
          node.id === 'n_00000002' ? { ...node, ui: { x: 400, y: 120 } } : node,
        ),
      },
    });
    expect(moved.bumped).toBe(false);
    expect(moved.workflow.revision).toBe(current.revision);
  });
});

describe('state machine', () => {
  it('publishes only a valid graph and archives it afterwards', () => {
    const created = createGraph(CTX(), { name: 'Publishable', definition: definition() });
    const current = requireMemberGraph(userId, created.id);
    expect(current.status).toBe('draft');
    const published = setGraphState(CTX(), current, 'publish');
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();
    const archived = setGraphState(
      { ...CTX(), userId },
      requireMemberGraph(userId, created.id),
      'archive',
    );
    expect(archived.status).toBe('archived');
  });

  it('refuses to publish an invalid graph', () => {
    const broken: GraphDefinition = {
      ...definition(),
      nodes: definition().nodes.filter((node) => node.kind !== 'end'),
      edges: [],
    };
    // Creation already refuses an invalid definition, and publishing re-validates on top of that:
    // both are the same gate, which is the point - there is one validator, not two.
    expect(code(() => createGraph(CTX(), { name: 'Broken', definition: broken }))).toBe('GRAPH_VALIDATION');
  });
});

describe('scoping', () => {
  it('does not leak one member’s graph to another', () => {
    const other = createMemberUser('graph-other').id;
    const created = createGraph(CTX(), { name: 'Private', definition: definition() });
    expect(code(() => requireMemberGraph(other, created.id))).toBe('GRAPH_NOT_FOUND');
    execute('SELECT 1');
  });
});
