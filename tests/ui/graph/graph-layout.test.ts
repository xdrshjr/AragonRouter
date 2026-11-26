/**
 * Canvas geometry (spec GW §4 item 94, §7.3).
 *
 * The layout is what makes a graph written by the planner - which carries no coordinates at
 * all - readable instead of a pile of boxes at the origin. It is a pure function, so the parts
 * that are easy to get subtly wrong (a cycle, an unreachable node, a member who already dragged
 * a box somewhere) are pinned here rather than by eye on a canvas.
 */
import { describe, expect, it } from 'vitest';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  edgeLabelPoint,
  edgePath,
  freeSpot,
  hitNode,
  layersOf,
  layoutGraph,
} from '@/components/console/graphs/graph-layout';
import type { GraphDefinitionView } from '@/components/console/graphs/graph-types';

const ENTRY = 'n_00000001';
const STEP = 'n_00000002';
const END = 'n_00000003';

function definition(patch: Partial<GraphDefinitionView> = {}): GraphDefinitionView {
  return {
    version: 1,
    entryNodeId: ENTRY,
    nodes: [
      { id: ENTRY, kind: 'entry', title: 'Start', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 2, timeoutTurns: 3 },
      { id: STEP, kind: 'step', title: 'Work', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 2, timeoutTurns: 3 },
      { id: END, kind: 'end', title: 'Done', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 1, timeoutTurns: 3 },
    ],
    edges: [
      { id: 'e_00000001', from: ENTRY, to: STEP, label: 'then', when: null },
      { id: 'e_00000002', from: STEP, to: END, label: 'then', when: null },
    ],
    variables: [],
    ...patch,
  };
}

describe('layering', () => {
  it('gives each node the depth of the longest path from the entry', () => {
    const layers = layersOf(definition());
    expect(layers.get(ENTRY)).toBe(0);
    expect(layers.get(STEP)).toBe(1);
    expect(layers.get(END)).toBe(2);
  });

  it('places a node nothing points at instead of dropping it', () => {
    const orphan = 'n_00000004';
    const layers = layersOf(
      definition({
        nodes: [
          ...definition().nodes,
          { id: orphan, kind: 'step', title: 'Orphan', purpose: 'p', instruction: 'i', doneWhen: 'd', budgetUnits: 400, maxVisits: 2, timeoutTurns: 3 },
        ],
      }),
    );
    expect(layers.get(orphan)).toBeGreaterThan(layers.get(END)!);
  });

  it('terminates on a deliberate cycle', () => {
    const cyclic = definition({
      edges: [
        ...definition().edges,
        { id: 'e_00000003', from: END, to: STEP, label: 'again', when: null },
      ],
    });
    expect(layersOf(cyclic).size).toBe(3);
  });
});

describe('placement', () => {
  it('lays a coordinate-less graph out as distinct, non-overlapping boxes', () => {
    const { positions, bounds } = layoutGraph(definition());
    const points = [...positions.values()];
    expect(points).toHaveLength(3);
    expect(new Set(points.map((point) => `${point.x},${point.y}`)).size).toBe(3);
    for (const point of points) {
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
    }
    expect(bounds.width).toBeGreaterThanOrEqual(640);
    expect(bounds.height).toBeGreaterThanOrEqual(360);
  });

  it('lets a stored coordinate win, because a dragged box must stay where it was left', () => {
    const moved = definition({
      nodes: definition().nodes.map((node) =>
        node.id === STEP ? { ...node, ui: { x: 900, y: 700 } } : node,
      ),
    });
    expect(layoutGraph(moved).positions.get(STEP)).toEqual({ x: 900, y: 700 });
  });

  it('sizes the bounding box so the right-most and bottom-most node fit', () => {
    const far = definition({
      nodes: definition().nodes.map((node) =>
        node.id === END ? { ...node, ui: { x: 2000, y: 1200 } } : node,
      ),
    });
    const { bounds } = layoutGraph(far);
    expect(bounds.width).toBeGreaterThan(2000 + NODE_WIDTH);
    expect(bounds.height).toBeGreaterThan(1200 + NODE_HEIGHT);
  });
});

describe('edges and hit testing', () => {
  it('draws a cubic Bézier from the right edge of one box to the left edge of the other', () => {
    const path = edgePath({ x: 0, y: 0 }, { x: 400, y: 100 });
    expect(path).toContain('C');
    expect(path.startsWith(`M ${NODE_WIDTH} ${NODE_HEIGHT / 2}`)).toBe(true);
  });

  it('puts a label between the two boxes', () => {
    const label = edgeLabelPoint({ x: 0, y: 0 }, { x: 400, y: 0 });
    expect(label.x).toBeGreaterThan(NODE_WIDTH);
    expect(label.y).toBeLessThan(NODE_HEIGHT);
  });

  it('hits the box under the pointer and nothing outside it', () => {
    const positions = new Map([[STEP, { x: 100, y: 100 }]]);
    const nodes = definition().nodes;
    expect(hitNode(nodes, positions, { x: 150, y: 150 })).toBe(STEP);
    expect(hitNode(nodes, positions, { x: 99, y: 150 })).toBeNull();
    expect(hitNode(nodes, positions, { x: 150, y: 100 + NODE_HEIGHT + 1 })).toBeNull();
  });

  it('offers a free spot to the right of everything already placed', () => {
    const spot = freeSpot(new Map([[STEP, { x: 100, y: 100 }]]));
    expect(spot.x).toBeGreaterThan(100 + NODE_WIDTH);
  });
});
