import { axisShare, axisTicks, niceAxis } from '@/components/landing/landing-motion';
import type { BenchmarkAxis } from '@/components/landing/landing-motion';
import {
  formatScore,
  formatSigned,
  gainOf,
  publishStateOf,
  scoreFor,
  scoreOf,
  verdictOf,
  type BenchmarkPublishState,
  type BenchmarkVerdict,
} from '@/components/landing/landing-benchmark-math';
import type {
  BenchmarkInput,
  BenchmarkModel,
  BenchmarkRole,
  BenchmarkSuite,
} from '@/components/landing/landing-benchmarks';
import type { MessageKey, MessageParams, Translate } from '@/i18n/types';

/**
 * The only place that decides *which* benchmark sentence the page is allowed to say.
 *
 * `LandingBenchmarks.tsx` renders what this module hands back and names none of the headline,
 * badge or method keys itself (a structure test enforces that). So a headline that claims
 * "matches" cannot be typed into a component: it has to fall out of the data. The same goes for
 * the provenance label - while a single score is not measured, the label is unconditional,
 * because nothing in the component is in a position to switch it off.
 */

const TITLE_KEY: Record<BenchmarkVerdict, MessageKey> = {
  matches: 'landing.benchmarks.title.matches',
  near: 'landing.benchmarks.title.near',
  behind: 'landing.benchmarks.title.behind',
};

/**
 * The provenance short label under the axis. `illustrative` says "reference values", which is a
 * statement of where the numbers come from rather than an apology for showing them.
 */
const SOURCE_KEY: Record<BenchmarkPublishState, MessageKey> = {
  measured: 'landing.benchmarks.source.measured',
  illustrative: 'landing.benchmarks.source.reference',
};

/** Unmeasured rounds have no measured note at all, so the table has exactly one branch. */
const METHOD_KEY: Partial<Record<BenchmarkPublishState, MessageKey>> = {
  measured: 'landing.benchmarks.method.measured',
};

/** A score and where it lands on the shared axis, ready for the chart or the table. */
export interface BenchmarkPointView {
  value: number;
  /** `formatScore(value)`. */
  text: string;
  /** Position on the track, as a share from the left (0..1). */
  at: number;
}

export interface BenchmarkRivalView extends BenchmarkPointView {
  id: string;
  name: string;
}

/** One suite: the dumbbell from the stock score to the evolved one, with the reference tick. */
export interface BenchmarkRowView {
  id: string;
  name: string;
  metric: string;
  base: BenchmarkPointView;
  ours: BenchmarkPointView;
  reference: BenchmarkPointView;
  rivals: readonly BenchmarkRivalView[];
  /** `landing.benchmarks.row.gain`, filled in. */
  gainText: string;
}

export interface BenchmarkTickView {
  value: number;
  at: number;
}

export interface BenchmarkChartView {
  axis: { min: number; max: number };
  ticks: readonly BenchmarkTickView[];
  rows: readonly BenchmarkRowView[];
  legend: Record<BenchmarkRole, string>;
  /** `landing.benchmarks.chart.caption`, filled in: where the axis starts, what the ticks are. */
  caption: string;
  replay: string;
}

export interface BenchmarkColumnView {
  id: string;
  name: string;
  role: BenchmarkRole;
}

export interface BenchmarkCellView {
  text: string;
  /** `landing.benchmarks.table.delta`'s signed value; empty outside the evolved column. */
  deltaText: string;
}

export interface BenchmarkTableRowView {
  id: string;
  name: string;
  metric: string;
  /** One per column, in `columns` order. */
  cells: readonly BenchmarkCellView[];
}

export interface BenchmarkTableView {
  caption: string;
  suite: string;
  /** The inline label in front of each signed distance, e.g. "vs reference". */
  delta: string;
  /** Plain role names for the column headers; the chart's legend carries the model names. */
  roles: Record<BenchmarkRole, string>;
  columns: readonly BenchmarkColumnView[];
  rows: readonly BenchmarkTableRowView[];
}

export interface BenchmarkSection {
  /** Chosen by `verdictOf`. */
  titleKey: MessageKey;
  titleParams: MessageParams;
  /**
   * True when every score is backed by a measured record. Kept for callers that ask; it no
   * longer chooses a colour, because the badge it used to colour is gone.
   */
  measured: boolean;
  /**
   * The measured note (`method.measured`), or `null` when nothing is measured.
   *
   * It is nullable rather than always-present because the unmeasured sentence ("the numbers
   * show the layout") no longer exists: `MessageKey = keyof typeof en`, so once that key is
   * deleted there is no legal value to put here, and rendering "reference values" followed by
   * an empty set of measured parameters would be a half-finished sentence. `null` says
   * "nothing to say" in the type itself.
   */
  methodKey: MessageKey | null;
  /** Lives and dies with `methodKey`: `{date, harness, samples}` when measured, else `null`. */
  methodParams: MessageParams | null;
  /** The provenance short label under the axis. Chosen by `publishStateOf`. Always rendered. */
  sourceKey: MessageKey;
  chart: BenchmarkChartView;
  table: BenchmarkTableView;
}

/** A model's display name: its proper noun, or the translated key for a neutral placeholder. */
export function modelLabel(model: BenchmarkModel, t: Translate): string {
  if (model.name !== null) return model.name;
  if (model.nameKey !== null) return t(model.nameKey);
  throw new Error(`benchmark model "${model.id}" has neither a name nor a name key`);
}

function modelOf(models: readonly BenchmarkModel[], role: BenchmarkRole): BenchmarkModel {
  const model = models.find((entry) => entry.role === role);
  if (!model) throw new Error(`benchmark data has no "${role}" model`);
  return model;
}

function point(value: number, axis: BenchmarkAxis): BenchmarkPointView {
  return { value, text: formatScore(value), at: axisShare(value, axis) };
}

function methodParams(input: BenchmarkInput, state: BenchmarkPublishState): MessageParams {
  if (state !== 'measured') return {};
  const used = input.provenances.filter((entry) => entry.status === 'measured');
  const samples = used
    .map((entry) => entry.samples)
    .filter((count): count is number => count !== null);
  return {
    date: used.map((entry) => entry.runAt ?? '').sort().at(-1) ?? '',
    harness: [...new Set(used.map((entry) => entry.harness ?? ''))].join(' / '),
    samples: samples.length > 0 ? Math.min(...samples) : 'n/a',
  };
}

function buildRow(
  suite: BenchmarkSuite,
  axis: BenchmarkAxis,
  models: readonly BenchmarkModel[],
  t: Translate,
): BenchmarkRowView {
  const rivals = models
    .filter((model) => model.role === 'competitor')
    .map((model) => ({
      id: model.id,
      name: modelLabel(model, t),
      ...point(scoreFor(suite, model.id), axis),
    }));
  return {
    id: suite.id,
    name: suite.name,
    metric: suite.metric,
    base: point(scoreOf(suite, 'base', models), axis),
    ours: point(scoreOf(suite, 'ours', models), axis),
    reference: point(scoreOf(suite, 'reference', models), axis),
    rivals,
    gainText: t('landing.benchmarks.row.gain', { gain: formatScore(gainOf(suite, models)) }),
  };
}

function buildLegend(
  models: readonly BenchmarkModel[],
  t: Translate,
): Record<BenchmarkRole, string> {
  const named = (role: BenchmarkRole, key: MessageKey): string =>
    `${t(key)} (${modelLabel(modelOf(models, role), t)})`;
  return {
    base: named('base', 'landing.benchmarks.legend.base'),
    ours: named('ours', 'landing.benchmarks.legend.ours'),
    reference: named('reference', 'landing.benchmarks.legend.reference'),
    competitor: t('landing.benchmarks.legend.competitor'),
  };
}

function buildChart(
  suites: readonly BenchmarkSuite[],
  models: readonly BenchmarkModel[],
  t: Translate,
): BenchmarkChartView {
  const values = suites.flatMap((suite) => suite.scores.map((score) => score.value));
  const axis = niceAxis(Math.min(...values), Math.max(...suites.map((suite) => suite.max)));
  return {
    axis: { min: axis.min, max: axis.max },
    ticks: axisTicks(axis).map((value) => ({ value, at: axisShare(value, axis) })),
    rows: suites.map((suite) => buildRow(suite, axis, models, t)),
    legend: buildLegend(models, t),
    caption: t('landing.benchmarks.chart.caption', {
      min: axis.min,
      max: axis.max,
      reference: modelLabel(modelOf(models, 'reference'), t),
    }),
    replay: t('landing.benchmarks.replay'),
  };
}

function buildTable(
  suites: readonly BenchmarkSuite[],
  models: readonly BenchmarkModel[],
  t: Translate,
): BenchmarkTableView {
  const columns = models.map((model) => ({
    id: model.id,
    name: modelLabel(model, t),
    role: model.role,
  }));
  return {
    caption: t('landing.benchmarks.table.caption'),
    suite: t('landing.benchmarks.table.suite'),
    delta: t('landing.benchmarks.table.delta'),
    roles: {
      base: t('landing.benchmarks.legend.base'),
      ours: t('landing.benchmarks.legend.ours'),
      reference: t('landing.benchmarks.legend.reference'),
      competitor: t('landing.benchmarks.legend.competitor'),
    },
    columns,
    rows: suites.map((suite) => ({
      id: suite.id,
      name: suite.name,
      metric: suite.metric,
      cells: models.map((model) => {
        const value = scoreFor(suite, model.id);
        const evolved = model.role === 'ours';
        const delta = evolved ? value - scoreOf(suite, 'reference', models) : 0;
        return { text: formatScore(value), deltaText: evolved ? formatSigned(delta) : '' };
      }),
    })),
  };
}

/** Everything `#benchmarks` renders, with every sentence already resolved for one language. */
export function buildBenchmarkSection(input: BenchmarkInput, t: Translate): BenchmarkSection {
  const { suites, models } = input;
  const state = publishStateOf(input);
  return {
    titleKey: state === 'measured' ? TITLE_KEY[verdictOf(suites, models)] : 'landing.benchmarks.title.example',
    titleParams: {
      model: modelLabel(modelOf(models, 'base'), t),
      reference: modelLabel(modelOf(models, 'reference'), t),
    },
    measured: state === 'measured',
    methodKey: METHOD_KEY[state] ?? null,
    methodParams: state === 'measured' ? methodParams(input, state) : null,
    sourceKey: SOURCE_KEY[state],
    chart: buildChart(suites, models, t),
    table: buildTable(suites, models, t),
  };
}
