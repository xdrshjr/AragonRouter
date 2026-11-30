'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useCountUp, useLandingEntrance } from '@/components/landing/use-landing-motion';
import { LINK_MS, STAGGER_MS } from '@/components/landing/landing-motion';
import { formatScore } from '@/components/landing/landing-benchmark-math';
import type {
  BenchmarkChartView,
  BenchmarkRowView,
  BenchmarkTickView,
} from '@/components/landing/landing-benchmark-view';
import { cn } from '@/components/ui/cn';

/**
 * The benchmark dot plot: one row per suite, a connector from the stock score to the evolved
 * one, the reference as a tick and the other models as hollow dots.
 *
 * A client island for exactly one reason - the entrance. The server renders `data-stage="2"`,
 * which is the finished picture: without JavaScript, in a crawler and under reduced motion this
 * is a static chart with every number in place. With JavaScript, an element that starts below
 * the fold is rewound to the origin and plays once when it scrolls in; the replay button plays
 * it again on request.
 *
 * The drawing is `aria-hidden`: it decorates the table below it, which carries the same values
 * as real cells. A screen reader gets the numbers once, not twice.
 */

/** One frame, so the browser paints the origin before anything grows. */
const STAGE_ONE_AFTER_MS = 30;

/** 0 = origin, 1 = the connectors grow, 2 = the reference and the rivals fade in. */
type Stage = 0 | 1 | 2;

const SETTLED: Stage = 2;
const FROM_TO = '→';

const MARKER = 'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full';

const REPLAY_BUTTON =
  'inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-surface-2 px-3 '
  + 'text-xs font-medium text-muted transition-colors duration-150 ease-console '
  + 'hover:border-border-strong hover:text-text focus-visible:outline '
  + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

interface LandingBenchmarkChartProps {
  view: BenchmarkChartView;
}

interface Phase {
  /** True while the row sits at the origin: numbers read zero and nothing is drawn yet. */
  origin: boolean;
  /** True while the connectors grow: the numbers count up. */
  counting: boolean;
}

/** `left` as a share of the track, so every marker is placed by data and nothing is measured. */
function at(position: number): CSSProperties {
  return { left: `${position * 100}%` };
}

function LegendItem({ mark, children }: { mark: ReactNode; children: ReactNode }): ReactNode {
  return (
    <li className="inline-flex items-center gap-2">
      {mark}
      <span>{children}</span>
    </li>
  );
}

function Axis({ ticks }: { ticks: readonly BenchmarkTickView[] }): ReactNode {
  return (
    <div className="relative h-4">
      {ticks.map((tick) => (
        <span
          key={tick.value}
          className="mono absolute -translate-x-1/2 text-2xs text-muted"
          style={at(tick.at)}
        >
          {tick.value}
        </span>
      ))}
    </div>
  );
}

interface NumberValueProps {
  target: number;
  phase: Phase;
  className?: string;
}

function NumberValue({ target, phase, className }: NumberValueProps): ReactNode {
  const value = useCountUp(target, phase.counting);
  let text = formatScore(target);
  if (phase.origin) text = formatScore(0);
  else if (phase.counting) text = value.toFixed(1);
  return (
    <span className={cn('mono tabular inline-block w-10 text-right text-xs', className)}>
      {text}
    </span>
  );
}

function Track({ row, ticks }: {
  row: BenchmarkRowView;
  ticks: readonly BenchmarkTickView[];
}): ReactNode {
  const width = `${(row.ours.at - row.base.at) * 100}%`;
  return (
    <div className="relative mt-2 h-10">
      {ticks.map((tick) => (
        <span key={tick.value} className="absolute inset-y-0 w-px bg-border" style={at(tick.at)} />
      ))}
      <span
        data-late
        className="landing-late absolute inset-y-0 w-0.5 -translate-x-1/2 bg-text"
        style={at(row.reference.at)}
      />
      {row.rivals.map((rival) => (
        <span
          key={rival.id}
          data-late
          className={cn('landing-late', MARKER, 'h-2.5 w-2.5 border border-muted bg-surface')}
          style={at(rival.at)}
        />
      ))}
      <span
        data-link
        className="landing-link absolute top-[calc(50%-1px)] h-0.5 bg-brand"
        style={{ left: `${row.base.at * 100}%`, width }}
      />
      <span className={cn(MARKER, 'h-3 w-3 bg-muted')} style={at(row.base.at)} />
      <span
        data-own
        className={cn(
          'landing-own',
          MARKER,
          'h-3.5 w-3.5 bg-brand shadow-[0_0_0_4px_var(--brand-soft)]',
        )}
        style={at(row.ours.at)}
      />
    </div>
  );
}

interface ChartRowProps {
  row: BenchmarkRowView;
  index: number;
  ticks: readonly BenchmarkTickView[];
  phase: Phase;
}

function ChartRow({ row, index, ticks, phase }: ChartRowProps): ReactNode {
  const style = { '--row-delay': `${index * STAGGER_MS}ms` } as CSSProperties;
  return (
    <li style={style} className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-text">
          {row.name}
          <span className="mono ml-2 text-2xs text-muted">{row.metric}</span>
        </p>
        <p className="flex items-baseline gap-2">
          <NumberValue target={row.base.value} phase={phase} className="text-muted" />
          <span className="text-muted">{FROM_TO}</span>
          <NumberValue target={row.ours.value} phase={phase} className="font-medium text-text" />
          <span
            data-own
            className="landing-own rounded-sm bg-brand px-1.5 py-0.5 text-2xs font-medium
              text-on-brand"
          >
            {row.gainText}
          </span>
        </p>
      </div>
      <Track row={row} ticks={ticks} />
    </li>
  );
}

export function LandingBenchmarkChart({ view }: LandingBenchmarkChartProps): ReactNode {
  const { host, entered } = useLandingEntrance();
  const [stage, setStage] = useState<Stage>(SETTLED);
  const timers = useRef<number[]>([]);

  function play(): void {
    for (const timer of timers.current) window.clearTimeout(timer);
    const rows = view.rows.length;
    timers.current = [
      window.setTimeout(() => setStage(1), STAGE_ONE_AFTER_MS),
      window.setTimeout(
        () => setStage(2),
        STAGE_ONE_AFTER_MS + LINK_MS + STAGGER_MS * (rows - 1),
      ),
    ];
    setStage(0);
  }

  // `entered` only ever turns true, once, so this is "play on first entrance" and nothing else.
  useEffect(() => {
    if (entered) play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered]);

  useEffect(
    () => () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    },
    [],
  );

  const phase: Phase = { origin: stage === 0, counting: stage === 1 };
  return (
    <div ref={host} data-chart="benchmarks" data-stage={stage}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <ul
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted"
        >
          <LegendItem mark={<span className="h-3 w-3 rounded-full bg-muted" />}>
            {view.legend.base}
          </LegendItem>
          <LegendItem mark={<span className="h-3 w-3 rounded-full bg-brand" />}>
            {view.legend.ours}
          </LegendItem>
          <LegendItem mark={<span className="h-4 w-0.5 bg-text" />}>
            {view.legend.reference}
          </LegendItem>
          <LegendItem mark={<span className="h-2.5 w-2.5 rounded-full border border-muted" />}>
            {view.legend.competitor}
          </LegendItem>
        </ul>
        <button type="button" onClick={play} className={REPLAY_BUTTON}>
          {view.replay}
        </button>
      </div>
      <div aria-hidden="true" className="mt-5">
        <Axis ticks={view.ticks} />
        <ul>
          {view.rows.map((row, index) => (
            <ChartRow key={row.id} row={row} index={index} ticks={view.ticks} phase={phase} />
          ))}
        </ul>
      </div>
      <p className="mt-4 text-xs leading-[18px] text-muted">{view.caption}</p>
    </div>
  );
}
