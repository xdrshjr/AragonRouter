'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLandingEntrance } from '@/components/landing/use-landing-motion';
import {
  RADAR,
  RADAR_TWEEN_MS,
  browserFrameClock,
  interpolateValues,
  prefersReducedMotion,
  radarLabelAnchor,
  radarPoints,
  radarVertex,
  tween,
} from '@/components/landing/landing-motion';
import { cn } from '@/components/ui/cn';

/**
 * The capability hexagon: a radar whose stock shape is a single spike (what a bare model can do
 * on its own) and whose evolved shape is the full hexagon.
 *
 * A client island for one reason - the tween. The server renders the finished shape, so without
 * JavaScript, in a crawler and under reduced motion this is a static diagram. With JavaScript an
 * element that starts below the fold collapses to the spike and expands once as it enters; the
 * two buttons then collapse and expand it on request.
 *
 * The numbers behind the polygon are coverage levels, not scores, and the caption under the
 * chart says so. Nothing here is measured, so nothing here is claimed as measured.
 */

export interface HexagonAxisView {
  id: string;
  name: string;
  base: number;
  boosted: number;
}

export interface LandingHexagonChartProps {
  axes: readonly HexagonAxisView[];
  labels: { chart: string; base: string; boosted: string };
}

/** Where the tween stands: 0 is the stock shape, 1 the evolved one. */
type Progress = 0 | 1;

const STOCK: Progress = 0;
const EVOLVED: Progress = 1;

const RING_LEVELS = [1, 2, 3, 4, 5] as const;

const TOGGLE =
  'inline-flex h-8 items-center rounded-md px-3 text-xs font-medium transition-colors '
  + 'duration-150 ease-console focus-visible:outline focus-visible:outline-2 '
  + 'focus-visible:outline-offset-2 focus-visible:outline-brand';
const TOGGLE_ON = 'border border-transparent bg-brand text-on-brand';
const TOGGLE_OFF = 'border border-border bg-surface-2 text-muted hover:text-text';

/** The grid - five rings and the six axes - plus a label at the end of every axis. */
function RadarFrame({ axes }: { axes: readonly HexagonAxisView[] }): ReactNode {
  const count = axes.length;
  return (
    <>
      {RING_LEVELS.map((level) => (
        <polygon
          key={level}
          points={radarPoints(axes.map(() => level))}
          className={cn(
            'fill-none stroke-border',
            level === RADAR.scaleMax && 'stroke-border-strong',
          )}
        />
      ))}
      {axes.map((axis, index) => {
        const end = radarVertex(index, count, RADAR.scaleMax);
        return (
          <line
            key={axis.id}
            x1={RADAR.centerX}
            y1={RADAR.centerY}
            x2={end.x}
            y2={end.y}
            className="stroke-border"
          />
        );
      })}
      {axes.map((axis, index) => {
        const anchor = radarLabelAnchor(index, count);
        const vertex = radarVertex(index, count, RADAR.labelRadius);
        const lift = index === 0 ? -6 : anchor === 'middle' ? 12 : 4;
        return (
          <text
            key={axis.id}
            x={vertex.x}
            y={vertex.y + lift}
            textAnchor={anchor}
            className="fill-muted text-xs"
          >
            {axis.name}
          </text>
        );
      })}
    </>
  );
}

export function LandingHexagonChart({ axes, labels }: LandingHexagonChartProps): ReactNode {
  const { host, entered } = useLandingEntrance();
  const [progress, setProgress] = useState<number>(EVOLVED);
  const [boosted, setBoosted] = useState(true);
  const cancel = useRef<(() => void) | null>(null);

  function glide(from: number, to: number): void {
    cancel.current?.();
    cancel.current = tween({
      from,
      to,
      durationMs: RADAR_TWEEN_MS,
      clock: browserFrameClock,
      onUpdate: setProgress,
    });
  }

  // `entered` only ever turns true, once: rewind to the spike, then expand out of it.
  useEffect(() => {
    if (!entered || prefersReducedMotion(window)) return;
    setProgress(STOCK);
    glide(STOCK, EVOLVED);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered]);

  useEffect(() => () => cancel.current?.(), []);

  function select(target: Progress): void {
    setBoosted(target === EVOLVED);
    if (target === progress || prefersReducedMotion(window)) {
      setProgress(target);
      cancel.current?.();
      return;
    }
    glide(progress, target);
  }

  const stock = axes.map((axis) => axis.base);
  const goal = axes.map((axis) => axis.boosted);
  const values = interpolateValues(stock, goal, progress);
  return (
    <div ref={host}>
      <div role="group" aria-label={labels.chart} className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={!boosted}
          onClick={() => select(STOCK)}
          className={cn(TOGGLE, boosted ? TOGGLE_OFF : TOGGLE_ON)}
        >
          {labels.base}
        </button>
        <button
          type="button"
          aria-pressed={boosted}
          onClick={() => select(EVOLVED)}
          className={cn(TOGGLE, boosted ? TOGGLE_ON : TOGGLE_OFF)}
        >
          {labels.boosted}
        </button>
      </div>
      <svg
        viewBox={`0 0 ${RADAR.width} ${RADAR.height}`}
        role="img"
        aria-label={labels.chart}
        className="mx-auto mt-4 block h-auto w-full max-w-[26rem]"
      >
        <RadarFrame axes={axes} />
        <polygon
          data-shape="base"
          points={radarPoints(stock)}
          className="fill-none stroke-muted"
          strokeWidth={1.5}
          strokeDasharray="4 4"
        />
        <polygon
          data-shape="boosted"
          points={radarPoints(values)}
          className="fill-brand stroke-brand"
          fillOpacity={0.16}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {values.map((value, index) => {
          const vertex = radarVertex(index, values.length, value);
          return (
            <circle
              key={axes[index]?.id ?? index}
              cx={vertex.x}
              cy={vertex.y}
              r={3.5}
              className="fill-brand"
            />
          );
        })}
      </svg>
    </div>
  );
}
