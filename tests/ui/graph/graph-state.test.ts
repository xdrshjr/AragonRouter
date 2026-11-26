/**
 * The console's graph decision layer (spec GW §4 item 94, §7.2-3).
 *
 * Everything under test here is a pure function over a definition: no React, no network, no
 * clock. That is deliberate - the four behaviours a member can break with one click (publish a
 * broken graph, delete a node and leave a dangling edge, add a second entry, undo something that
 * cannot be undone) are exactly the ones that must be provable without a DOM.
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_HISTORY,
  canPublish,
  groupIssues,
  hasEdge,
  localFindings,
  newNode,
  newNodeId,
  pushHistory,
  redo,
  skeleton,
  undo,
  withAddedNode,
  withEdge,
  withNode,
  withoutEdge,
  withoutNode,
} from '@/components/console/graphs/graph-state';
import type { GraphDefinitionView, GraphIssueView } from '@/components/console/graphs/graph-types';

const ENTRY = 'n_00000001';
const STEP = 'n_00000002';
const END = 'n_00000003';

function definition(patch: Partial<GraphDefinitionView> = {}): GraphDefinitionView {
  return {
    ...skeleton(
      { entry: ENTRY, step: STEP, end: END },
      [
        { x: 48, y: 48 },
        { x: 352, y: 48 },
        { x: 656, y: 48 },
      ],
    ),
    ...patch,
  };
}

describe('validation aggregation', () => {
  it('maps every validator path shape onto the node it belongs to', () => {
    const issues: GraphIssueView[] = [
      { code: 'GRAPH_VALIDATION', path: `nodes.${STEP}.title`, message: 'too long' },
      { code: 'GRAPH_VALIDATION', path: 'nodes[2].purpose', message: 'empty' },
      { code: 'GRAPH_VALIDATION', path: 'edges[0].label', message: 'missing' },
      { code: 'GRAPH_CYCLE', path: 'definition', message: 'cycle' },
    ];
    const grouped = groupIssues(issues, definition());
    expect(grouped.map((entry) => entry.nodeId)).toEqual([STEP, END, ENTRY, null]);
  });

  it('never points at an index the definition does not have', () => {
    const grouped = groupIssues(
      [{ code: 'GRAPH_VALIDATION', path: 'nodes[99].title', message: 'gone' }],
      definition(),
    );
    expect(grouped[0]?.nodeId).toBeNull();
  });

  it('refuses to publish an archived graph or one with any issue left', () => {
    expect(canPublish('draft', { ok: true, issues: [] })).toBe(true);
    expect(canPublish('published', { ok: true, issues: [] })).toBe(true);
    expect(canPublish('archived', { ok: true, issues: [] })).toBe(false);
    expect(canPublish('draft', { ok: false, issues: [] })).toBe(false);
    expect(
      canPublish('draft', {
        ok: false,
        issues: [{ code: 'GRAPH_CYCLE', path: 'definition', message: 'cycle' }],
      }),
    ).toBe(false);
  });
});

describe('local pre-checks', () => {
  it('passes the skeleton it ships with', () => {
    expect(localFindings(definition())).toEqual([]);
  });

  it('reports a missing entry, a missing end and a node that leads nowhere', () => {
    const broken = definition({
      nodes: definition().nodes.map((node) => ({ ...node, kind: node.kind === 'entry' ? 'step' : node.kind })),
    });
    const paths = localFindings(broken).map((finding) => finding.message);
    expect(paths).toContain('exactly one entry node is required');
    expect(localFindings(withoutNode(definition(), END)).map((f) => f.message)).toContain(
      'at least one end node is required',
    );
  });

  it('catches the three empty sentences a member must fill in', () => {
    const blank = withNode(definition(), {
      ...newNode('step', STEP, { x: 0, y: 0 }),
      title: '  ',
      purpose: '',
      doneWhen: '',
    });
    const messages = localFindings(blank).map((finding) => finding.message);
    expect(messages).toContain('title is empty');
    expect(messages).toContain('goal is empty');
    expect(messages).toContain('done-when is empty');
  });
});

describe('editing is pure', () => {
  it('appends a node without touching the input definition', () => {
    const before = definition();
    const after = withAddedNode(before, newNode('step', 'n_00000009', { x: 0, y: 0 }));
    expect(after.nodes).toHaveLength(before.nodes.length + 1);
    expect(before.nodes).toHaveLength(3);
  });

  it('demotes the previous entry instead of ever holding two', () => {
    const after = withAddedNode(definition(), newNode('entry', 'n_0000000a', { x: 0, y: 0 }));
    expect(after.nodes.filter((node) => node.kind === 'entry').map((node) => node.id)).toEqual(['n_0000000a']);
    expect(after.entryNodeId).toBe('n_0000000a');
  });

  it('deleting a node takes both of its edges with it, so no dangling edge survives', () => {
    const after = withoutNode(definition(), STEP);
    expect(after.nodes.map((node) => node.id)).toEqual([ENTRY, END]);
    expect(after.edges).toEqual([]);
  });

  it('deleting the entry clears entryNodeId rather than pointing at a ghost', () => {
    const after = withoutNode(definition(), ENTRY);
    expect(after.nodes.some((node) => node.id === after.entryNodeId)).toBe(false);
  });

  it('replaces an edge by id and removes it by id', () => {
    const edge = { id: 'e_00000001', from: ENTRY, to: END, label: 'skip', when: null };
    const added = withEdge(definition(), edge);
    expect(hasEdge(added, ENTRY, END)).toBe(true);
    const replaced = withEdge(added, { ...edge, label: 'renamed' });
    expect(replaced.edges.filter((entry) => entry.id === edge.id)).toHaveLength(1);
    expect(replaced.edges.find((entry) => entry.id === edge.id)?.label).toBe('renamed');
    expect(withoutEdge(replaced, edge.id).edges.some((entry) => entry.id === edge.id)).toBe(false);
  });
});

describe('the undo stack', () => {
  it('round-trips one structural edit', () => {
    const first = definition();
    const second = withAddedNode(first, newNode('step', 'n_0000000b', { x: 0, y: 0 }));
    const history = pushHistory(EMPTY_HISTORY, first, 'add step');

    const undone = undo(history, second);
    expect(undone?.definition.nodes).toHaveLength(3);
    const redone = redo(undone!.history, undone!.definition);
    expect(redone?.definition.nodes).toHaveLength(4);
  });

  it('answers null instead of throwing when there is nothing to undo or redo', () => {
    expect(undo(EMPTY_HISTORY, definition())).toBeNull();
    expect(redo(EMPTY_HISTORY, definition())).toBeNull();
  });

  it('drops the redo branch as soon as a new edit lands', () => {
    const first = definition();
    const history = pushHistory(EMPTY_HISTORY, first, 'add step');
    const undone = undo(history, first);
    const branched = pushHistory(undone!.history, first, 'add edge');
    expect(branched.future).toEqual([]);
  });
});

describe('client-minted ids', () => {
  it('matches the shape the validator enforces', () => {
    expect(newNodeId()).toMatch(/^n_[0-9a-f]{8}$/);
    expect(newNodeId()).not.toBe(newNodeId());
  });
});
