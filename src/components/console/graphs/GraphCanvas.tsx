'use client';

import { useCallback, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { GraphNodeCard } from '@/components/console/graphs/GraphNodeCard';
import { GraphEdgeEditor } from '@/components/console/graphs/GraphEdgeEditor';
import {
  edgeLabelPoint,
  edgePath,
  hitNode,
  layoutGraph,
  NODE_HEIGHT,
  NODE_WIDTH,
  type Point,
} from '@/components/console/graphs/graph-layout';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphDefinitionView, GraphEdgeView } from '@/components/console/graphs/graph-types';

export interface GraphCanvasProps {
  definition: GraphDefinitionView;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Called with the new coordinates when a node is dragged; the canvas owns no state. */
  onMove: (id: string, at: Point) => void;
  onEdgeChange: (edge: GraphEdgeView) => void;
  onEdgeDelete: (edgeId: string) => void;
  /** Read-only mode: the run timeline and the template preview only look. */
  readOnly?: boolean;
}

interface DragState {
  id: string;
  /** Offset from the node origin to the pointer, so the card does not jump on grab. */
  dx: number;
  dy: number;
}

/**
 * The hand-written canvas (spec GW item 65, §7.3).
 *
 * No third-party graph library: the dependency list of this project is a promise, and a canvas
 * that renders boxes and Bézier curves does not need one. The consequence is that *this* file
 * owns pointer capture, panning, zooming and hit testing - which is why the geometry lives in
 * `graph-layout.ts` as pure functions and this component stays about events.
 *
 * Accessibility follows the design's rule: node cards are focusable buttons (a screen reader can
 * walk the workflow), and the connections are also rendered as an editable list below the canvas,
 * because an SVG path can never be a keyboard target.
 */
export function GraphCanvas({
  definition,
  selectedId,
  onSelect,
  onMove,
  onEdgeChange,
  onEdgeDelete,
  readOnly = false,
}: GraphCanvasProps): ReactNode {
  const { t } = useI18n();
  const layout = useMemo(() => layoutGraph(definition), [definition]);
  const [view, setView] = useState({ tx: 0, ty: 0, scale: 1 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [activeEdge, setActiveEdge] = useState<string | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);

  const entries = useMemo(
    () => definition.nodes.map((node, index) => ({ node, index: index + 1, total: definition.nodes.length })),
    [definition.nodes],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (readOnly) return;
      const rect = surface.current?.getBoundingClientRect();
      if (!rect) return;
      const point: Point = {
        x: (event.clientX - rect.left - view.tx) / view.scale,
        y: (event.clientY - rect.top - view.ty) / view.scale,
      };
      const id = hitNode(definition.nodes, layout.positions, point);
      if (!id) {
        onSelect(null);
        return;
      }
      const at = layout.positions.get(id);
      if (!at) return;
      onSelect(id);
      setDrag({ id, dx: point.x - at.x, dy: point.y - at.y });
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [definition.nodes, layout.positions, onSelect, readOnly, view.scale, view.tx, view.ty],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (!drag) return;
      const rect = surface.current?.getBoundingClientRect();
      if (!rect) return;
      const point: Point = {
        x: (event.clientX - rect.left - view.tx) / view.scale,
        y: (event.clientY - rect.top - view.ty) / view.scale,
      };
      onMove(drag.id, { x: Math.max(0, point.x - drag.dx), y: Math.max(0, point.y - drag.dy) });
    },
    [drag, onMove, view.scale, view.tx, view.ty],
  );

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    setDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const onWheel = useCallback((event: React.WheelEvent<HTMLDivElement>): void => {
    // Zoom is a canvas gesture, not a page scroll: the panel never jumps while the member works.
    event.preventDefault();
    setView((current) => ({
      ...current,
      scale: Math.min(1.8, Math.max(0.4, current.scale - event.deltaY * 0.0012)),
    }));
  }, []);

  const pan = useCallback((dx: number, dy: number): void => {
    setView((current) => ({ ...current, tx: current.tx + dx, ty: current.ty + dy }));
  }, []);

  const selectedEdge = definition.edges.find((edge) => edge.id === activeEdge) ?? null;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="rounded border border-border-strong px-1.5 py-0.5 text-[11px] text-muted hover:text-text"
          onClick={() => pan(-60, 0)}
          aria-label={t('graph.action.panLeft')}
        >
          ←
        </button>
        <button
          type="button"
          className="rounded border border-border-strong px-1.5 py-0.5 text-[11px] text-muted hover:text-text"
          onClick={() => pan(60, 0)}
          aria-label={t('graph.action.panRight')}
        >
          →
        </button>
        <button
          type="button"
          className="rounded border border-border-strong px-1.5 py-0.5 text-[11px] text-muted hover:text-text"
          onClick={() => setView({ tx: 0, ty: 0, scale: 1 })}
        >
          {t('graph.action.fitView')}
        </button>
        <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">
          {Math.round(view.scale * 100)}%
        </span>
      </div>

      <div
        ref={surface}
        role="application"
        aria-label={t('graph.title')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        className={cn(
          'relative min-h-[420px] flex-1 overflow-hidden rounded-md border border-border-strong',
          'bg-[radial-gradient(circle_at_1px_1px,var(--border)_1px,transparent_0)] bg-[length:16px_16px]',
          drag ? 'cursor-grabbing' : 'cursor-grab',
        )}
        style={{ touchAction: 'none' }}
      >
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden
          viewBox={`0 0 ${layout.bounds.width} ${layout.bounds.height}`}
        >
          <defs>
            <marker id="graph-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" className="text-muted" />
            </marker>
          </defs>
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
            {definition.edges.map((edge) => {
              const from = layout.positions.get(edge.from);
              const to = layout.positions.get(edge.to);
              if (!from || !to) return null;
              const label = edgeLabelPoint(from, to);
              return (
                <g key={edge.id} className="text-border-strong">
                  <path
                    d={edgePath(from, to)}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={activeEdge === edge.id ? 2 : 1.25}
                    markerEnd="url(#graph-arrow)"
                  />
                  {edge.when === null ? null : (
                    <g>
                      <rect
                        x={label.x - 28}
                        y={label.y - 8}
                        width={56}
                        height={16}
                        rx={8}
                        className="fill-surface stroke-border-strong"
                        strokeWidth={0.75}
                      />
                      <text
                        x={label.x}
                        y={label.y + 3.5}
                        textAnchor="middle"
                        className="fill-muted"
                        style={{ fontSize: 9 }}
                      >
                        {edge.when.op}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        <div
          className="absolute inset-0"
          style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, transformOrigin: '0 0' }}
        >
          {entries.map(({ node, index, total }) => {
            const at = layout.positions.get(node.id);
            if (!at) return null;
            return (
              <div key={node.id} className="absolute" style={{ left: at.x, top: at.y, width: NODE_WIDTH, height: NODE_HEIGHT }}>
                <GraphNodeCard
                  node={node}
                  selected={selectedId === node.id}
                  index={index}
                  total={total}
                  onSelect={onSelect}
                />
              </div>
            );
          })}
        </div>
      </div>

      <details className="rounded-md border border-border-strong bg-surface px-2.5 py-1.5">
        <summary className="cursor-pointer text-[11px] uppercase tracking-wide text-muted">
          {t('graph.canvas.edgeList')} ({definition.edges.length})
        </summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {definition.edges.map((edge) => (
            <div key={edge.id} onFocus={() => setActiveEdge(edge.id)} onMouseEnter={() => setActiveEdge(edge.id)}>
              <GraphEdgeEditor edge={edge} onChange={onEdgeChange} onDelete={onEdgeDelete} />
            </div>
          ))}
        </div>
        {selectedEdge === null ? null : <p className="mt-1 font-mono text-[10px] text-muted">{selectedEdge.id}</p>}
      </details>
      <p className="text-[11px] text-muted">{t('graph.canvas.hint')}</p>
    </div>
  );
}
