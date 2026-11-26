/**
 * Layered layout for the canvas (spec GW §7.3, item 75): topology first, then barycentre
 * ordering, then a plain left-to-right placement.
 *
 * Pure functions only - no React, no DOM, no clock - so the interesting part is unit-testable and
 * the canvas component stays about pointer events and painting.
 *
 * Coordinates are optional in the definition (`nodes[].ui`): a graph written by the planner has
 * none, and "no coordinates" has to produce a readable picture rather than a pile at (0, 0).
 */
import type { GraphDefinitionView, GraphEdgeView, GraphNodeView } from '@/components/console/graphs/graph-types';

export interface Point {
  x: number;
  y: number;
}

export const NODE_WIDTH = 208;
export const NODE_HEIGHT = 96;
const COLUMN_GAP = 96;
const ROW_GAP = 40;
const ORIGIN = 48;

export interface LayoutResult {
  positions: Map<string, Point>;
  /** The bounding box of every placed node, so the canvas can size its `viewBox`. */
  bounds: { width: number; height: number };
}

/** The longest-path layer of every node reachable from the entry; unreachable ones layer last. */
export function layersOf(definition: GraphDefinitionView): Map<string, number> {
  const layer = new Map<string, number>();
  const outgoing = new Map<string, GraphEdgeView[]>();
  for (const edge of definition.edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }
  const entry =
    definition.nodes.find((node) => node.kind === 'entry')?.id ??
    definition.entryNodeId ??
    definition.nodes[0]?.id ??
    '';
  const visit = (id: string, depth: number, guard: Set<string>): void => {
    if (guard.has(id)) return;
    const known = layer.get(id) ?? -1;
    if (depth <= known) return;
    layer.set(id, depth);
    guard.add(id);
    for (const edge of outgoing.get(id) ?? []) visit(edge.to, depth + 1, guard);
    guard.delete(id);
  };
  if (entry.length > 0) visit(entry, 0, new Set());
  // Anything the walk did not reach still needs a place: put it one column past the rest.
  const deepest = [...layer.values()].reduce((worst, value) => Math.max(worst, value), 0);
  for (const node of definition.nodes) if (!layer.has(node.id)) layer.set(node.id, deepest + 1);
  return layer;
}

/** Barycentre ordering: a node sits near the average row of the nodes that point at it. */
function orderWithinLayers(definition: GraphDefinitionView, layers: Map<string, number>): Map<number, string[]> {
  const byLayer = new Map<number, string[]>();
  for (const node of definition.nodes) {
    const index = layers.get(node.id) ?? 0;
    byLayer.set(index, [...(byLayer.get(index) ?? []), node.id]);
  }
  const incoming = new Map<string, string[]>();
  for (const edge of definition.edges) {
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);
  }
  const rowOf = new Map<string, number>();
  const ordered = new Map<number, string[]>();
  const indices = [...byLayer.keys()].sort((a, b) => a - b);
  for (const index of indices) {
    const ids = [...(byLayer.get(index) ?? [])];
    ids.sort((a, b) => {
      const weight = (id: string): number => {
        const parents = (incoming.get(id) ?? []).map((parent) => rowOf.get(parent)).filter((row): row is number => row !== undefined);
        if (parents.length === 0) return Number.MAX_SAFE_INTEGER;
        return parents.reduce((sum, row) => sum + row, 0) / parents.length;
      };
      return weight(a) - weight(b) || a.localeCompare(b);
    });
    ids.forEach((id, row) => rowOf.set(id, row));
    ordered.set(index, ids);
  }
  return ordered;
}

/**
 * Where every node goes.
 *
 * Stored `ui` coordinates win: a member who moved a box expects to find it where they left it,
 * and re-laying out on every load would undo that work. Only the nodes without coordinates are
 * placed by the algorithm, in the same column order so the two coexist.
 */
export function layoutGraph(definition: GraphDefinitionView): LayoutResult {
  const positions = new Map<string, Point>();
  const layers = layersOf(definition);
  const ordered = orderWithinLayers(definition, layers);
  let width = 0;
  let height = 0;
  for (const [index, ids] of [...ordered.entries()].sort((a, b) => a[0] - b[0])) {
    ids.forEach((id, row) => {
      const node = definition.nodes.find((entry) => entry.id === id);
      const stored = node?.ui;
      const point = stored
        ? { x: stored.x, y: stored.y }
        : { x: ORIGIN + index * (NODE_WIDTH + COLUMN_GAP), y: ORIGIN + row * (NODE_HEIGHT + ROW_GAP) };
      positions.set(id, point);
      width = Math.max(width, point.x + NODE_WIDTH + ORIGIN);
      height = Math.max(height, point.y + NODE_HEIGHT + ORIGIN);
    });
  }
  return {
    positions,
    bounds: { width: Math.max(width, 640), height: Math.max(height, 360) },
  };
}

/** A cubic Bézier from the right edge of `from` to the left edge of `to`. */
export function edgePath(from: Point, to: Point): string {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/** The midpoint of that curve, where a conditional edge prints its label. */
export function edgeLabelPoint(from: Point, to: Point): Point {
  return {
    x: (from.x + NODE_WIDTH + to.x) / 2,
    y: (from.y + NODE_HEIGHT / 2 + to.y + NODE_HEIGHT / 2) / 2,
  };
}

/** True when `point` is inside a node box: the hit test the pointer handlers use. */
export function hitNode(nodes: readonly GraphNodeView[], positions: Map<string, Point>, point: Point): string | null {
  for (const node of nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    if (point.x >= at.x && point.x <= at.x + NODE_WIDTH && point.y >= at.y && point.y <= at.y + NODE_HEIGHT) {
      return node.id;
    }
  }
  return null;
}

/** The next spot for a brand-new node: right of the widest column, at the top. */
export function freeSpot(positions: Map<string, Point>): Point {
  let right = ORIGIN;
  for (const point of positions.values()) right = Math.max(right, point.x + NODE_WIDTH + COLUMN_GAP);
  return { x: right, y: ORIGIN };
}
