/**
 * Motion arithmetic for the landing page: easing, one cancellable tween, the radar's geometry
 * and the benchmark chart's axis.
 *
 * Pure functions and constants only - no React, and no `window` until a tween actually runs -
 * so the unit suite can exercise all of it in plain Node (`tests/unit/landing/motion.test.ts`).
 *
 * The durations here are the single source of truth. `globals.css` repeats two of them
 * (`.landing-link`, `.landing-own`) because a stylesheet cannot read a TypeScript constant, and
 * `structure.test.ts` fails when the two disagree.
 */

/** Scroll reveal: how long one element takes to fade and rise into place. */
export const REVEAL_MS = 520;

/**
 * An element only counts as "below the fold" when its top is below this share of the viewport.
 * Anything already in view at hydration is never armed, so content the visitor is looking at
 * can never disappear and come back.
 */
export const ENTRANCE_LINE_RATIO = 0.88;

/** The observer fires slightly before the element is fully inside the viewport. */
export const ENTRANCE_ROOT_MARGIN = '0px 0px -8% 0px';

/** Benchmark chart: how long one connector takes to grow from the stock to the evolved marker. */
export const LINK_MS = 700;

/** Benchmark chart: how much later each row starts than the one above it. */
export const STAGGER_MS = 60;

/** How long a score takes to count up from zero. */
export const COUNT_UP_MS = 900;

/** Radar: how long the evolved polygon takes to expand out of the stock one. */
export const RADAR_TWEEN_MS = 900;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Fast start, soft landing. Exactly 0 at 0, exactly 1 at 1, never decreasing between. */
export function easeOutCubic(progress: number): number {
  const clamped = clamp01(progress);
  return 1 - (1 - clamped) ** 3;
}

export function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/**
 * Whether the visitor asked for less motion. Read off the target rather than the global so the
 * decision layer stays testable without a DOM; there is no `try/catch` on purpose - a browser
 * that can run the rest of this module has `matchMedia`.
 */
export function prefersReducedMotion(target: Pick<Window, 'matchMedia'>): boolean {
  return target.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface FrameClock {
  request(callback: (time: number) => void): number;
  cancel(handle: number): void;
}

/** Reads `window` lazily, so importing this module on the server is harmless. */
export const browserFrameClock: FrameClock = {
  request: (callback) => window.requestAnimationFrame(callback),
  cancel: (handle) => window.cancelAnimationFrame(handle),
};

export interface TweenOptions {
  from: number;
  to: number;
  durationMs: number;
  clock: FrameClock;
  onUpdate: (value: number) => void;
  onDone?: () => void;
}

/**
 * Runs one eased tween and returns a function that cancels it. The first frame reports `from`
 * whatever its timestamp, so the value never jumps ahead of what has been painted.
 */
export function tween(options: TweenOptions): () => void {
  const { from, to, durationMs, clock, onUpdate, onDone } = options;
  let handle: number | null = null;
  let startedAt: number | null = null;
  let cancelled = false;

  const frame = (time: number): void => {
    handle = null;
    if (cancelled) return;
    if (startedAt === null) startedAt = time;
    const progress = durationMs <= 0 ? 1 : clamp01((time - startedAt) / durationMs);
    onUpdate(lerp(from, to, easeOutCubic(progress)));
    if (progress < 1) {
      handle = clock.request(frame);
      return;
    }
    onDone?.();
  };

  handle = clock.request(frame);
  return () => {
    cancelled = true;
    if (handle !== null) clock.cancel(handle);
  };
}

/** The radar's box, in its own pixel space (the `viewBox` of the SVG). */
export const RADAR = {
  width: 400,
  height: 312,
  centerX: 200,
  centerY: 156,
  radius: 108,
  scaleMax: 5,
  labelRadius: 132,
} as const;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The vertex of axis `index` at coverage `value`. Angles start at the top and run clockwise. */
export function radarVertex(index: number, count: number, value: number): Point {
  const angle = ((-90 + (360 / count) * index) * Math.PI) / 180;
  const reach = (RADAR.radius * value) / RADAR.scaleMax;
  return {
    x: RADAR.centerX + reach * Math.cos(angle),
    y: RADAR.centerY + reach * Math.sin(angle),
  };
}

/** A polygon for the SVG `points` attribute: `"x,y x,y …"`, two decimals. */
export function radarPoints(values: readonly number[]): string {
  return values
    .map((value, index) => {
      const vertex = radarVertex(index, values.length, value);
      return `${vertex.x.toFixed(2)},${vertex.y.toFixed(2)}`
    })
    .join(' ');
}

/** Where an axis label hangs off its vertex: top and bottom centred, the rest turned outward. */
export function radarLabelAnchor(index: number, count: number): 'start' | 'middle' | 'end' {
  if (index === 0 || index === count / 2) return 'middle';
  return index < count / 2 ? 'start' : 'end';
}

export function interpolateValues(
  from: readonly number[],
  to: readonly number[],
  progress: number,
): number[] {
  return to.map((target, index) => lerp(from[index] ?? target, target, progress));
}

export interface BenchmarkAxis {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const AXIS_STEP = 10;
/** Scores are padded away from the axis ends so a marker never sits on the frame. */
const AXIS_PADDING = 6;

/**
 * The one axis every benchmark row shares, so rows can be read against each other: whole tens,
 * never below zero, ending at the suites' ceiling. A dot plot may start above zero - nothing is
 * encoded by length - but the start is printed on the chart, never hidden.
 */
export function niceAxis(lowest: number, highest: number): BenchmarkAxis {
  const min = Math.max(0, Math.floor((lowest - AXIS_PADDING) / AXIS_STEP) * AXIS_STEP);
  return { min, max: Math.max(highest, min + AXIS_STEP), step: AXIS_STEP };
}

/** Where a score sits on the axis, as a share of the track (clamped to `0..1`). */
export function axisShare(value: number, axis: BenchmarkAxis): number {
  return clamp01((value - axis.min) / (axis.max - axis.min));
}

/** The labelled ticks of an axis, from `min` to `max` inclusive. */
export function axisTicks(axis: BenchmarkAxis): number[] {
  const count = Math.round((axis.max - axis.min) / axis.step);
  return Array.from({ length: count + 1 }, (_, index) => axis.min + index * axis.step);
}
