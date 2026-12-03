/**
 * AC-129 .. AC-133: the benchmark data is valid, the headline follows it, and the disclosure
 * cannot be switched off from a component.
 *
 * Everything here runs in plain Node against the data modules and the source text; nothing is
 * rendered and nothing is fetched.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BENCHMARK_INPUT,
  type BenchmarkInput,
  type BenchmarkProvenance,
} from '@/components/landing/landing-benchmarks';
import {
  assertMeasuredLedgers,
  formatScore,
  formatSigned,
  gainOf,
  meanGain,
  publishStateOf,
  validateBenchmarks,
  verdictOf,
} from '@/components/landing/landing-benchmark-math';
import { buildBenchmarkSection } from '@/components/landing/landing-benchmark-view';
import { createTranslator } from '@/i18n/translate';

const root = process.cwd();
const LANDING_DIR = 'src/components/landing';
const { t } = createTranslator('en');

type Score = BenchmarkInput['suites'][number]['scores'][number];
type Edit = (scores: readonly Score[]) => readonly Score[];

const MEASURED: BenchmarkProvenance = {
  id: 'run-1',
  status: 'measured',
  runAt: '2026-12-01',
  harness: 'stub harness',
  samples: 3,
  evidence: 'docs/benchmarks/run-1.md',
};

const SKETCH: BenchmarkProvenance = { ...MEASURED, id: 'sketch', status: 'illustrative' };

const isModel = (modelId: string) => (score: Score): boolean => score.modelId === modelId;

function rewrite(
  input: BenchmarkInput,
  edit: Edit,
  pick: (index: number) => boolean,
): BenchmarkInput {
  return {
    ...input,
    suites: input.suites.map((suite, index) =>
      pick(index) ? { ...suite, scores: [...edit(suite.scores)] } : suite,
    ),
  };
}

const editFirstSuite = (input: BenchmarkInput, edit: Edit): BenchmarkInput =>
  rewrite(input, edit, (index) => index === 0);

const editEverySuite = (input: BenchmarkInput, edit: Edit): BenchmarkInput =>
  rewrite(input, edit, () => true);

/** The shipped data, with every score re-pointed at one provenance. */
function citing(input: BenchmarkInput, provenance: BenchmarkProvenance): BenchmarkInput {
  return editEverySuite(
    { ...input, provenances: [provenance] },
    (scores) => scores.map((score) => ({ ...score, provenanceId: provenance.id })),
  );
}

function ledgerOf(input: BenchmarkInput): string {
  return input.suites
    .flatMap((suite) =>
      suite.scores.map((score) => `${suite.id} ${score.modelId} ${formatScore(score.value)}`),
    )
    .join('\n');
}

describe('AC-129: the benchmark data is valid', () => {
  it('breaks none of the rules as shipped', () => {
    expect(validateBenchmarks(BENCHMARK_INPUT)).toEqual([]);
  });

  it.each([
    [
      'no reference score',
      (scores) => scores.filter((score) => !isModel('claude-opus-5-5')(score)),
      '0 reference',
    ],
    [
      'no stock score',
      (scores) => scores.filter((score) => score.modelId !== 'deepseek-flash'),
      '0 base',
    ],
    [
      'no competitor',
      (scores) => scores.filter((score) => !score.modelId.startsWith('rival-')),
      'no competitor',
    ],
    [
      'two evolved scores',
      (scores) => [...scores, { ...scores[1]!, modelId: 'claude-opus-5-5' }],
      '2 reference',
    ],
  ] satisfies readonly [string, Edit, string][])(
    'names the problem when a suite has %s',
    (_label, edit, text) => {
      const problems = validateBenchmarks(editFirstSuite(BENCHMARK_INPUT, edit)).join('\n');
      expect(problems).toContain(text);
    },
  );

  it.each([
    ['above the ceiling', 101],
    ['below zero', -1],
  ] satisfies readonly [string, number][])('names a score %s', (_label, value) => {
    const edit: Edit = (scores) =>
      scores.map((score) => (isModel('rival-a')(score) ? { ...score, value } : score));
    expect(validateBenchmarks(editFirstSuite(BENCHMARK_INPUT, edit)).join('\n'))
      .toContain(`suite "swe-bench-verified": ${value} for "rival-a" is outside 0..100`);
  });

  it('names a duplicate id, an unknown model and a provenance it cannot find', () => {
    const [first] = BENCHMARK_INPUT.models;
    if (!first) throw new Error('the benchmark data has no models');
    const twin = { ...first, id: 'claude-opus-5-5' };
    const doubled: BenchmarkInput = {
      ...BENCHMARK_INPUT,
      models: [...BENCHMARK_INPUT.models, twin],
    };
    expect(validateBenchmarks(doubled).join('\n')).toContain('duplicate id "claude-opus-5-5"');

    const orphan: BenchmarkInput = { ...BENCHMARK_INPUT, models: BENCHMARK_INPUT.models.slice(1) };
    expect(validateBenchmarks(orphan).join('\n')).toContain('score for the unknown model');

    const stray = { ...citing(BENCHMARK_INPUT, MEASURED), provenances: [] };
    expect(validateBenchmarks(stray).join('\n')).toContain('cites an unknown provenance');
  });

  it('refuses too few suites and a measured record without its run details', () => {
    const few: BenchmarkInput = { ...BENCHMARK_INPUT, suites: BENCHMARK_INPUT.suites.slice(0, 2) };
    expect(validateBenchmarks(few).join('\n')).toContain('fewer than the 4 required');

    const bare = citing(BENCHMARK_INPUT, {
      ...MEASURED,
      runAt: null,
      harness: null,
      evidence: null,
    });
    const problems = validateBenchmarks(bare).join('\n');
    expect(problems).toContain('is measured but has no runAt');
    expect(problems).toContain('has no harness');
    expect(problems).toContain('has no evidence');
  });
});

describe('AC-130: the publish state follows the records, and a measurement has a ledger', () => {
  it('is illustrative as shipped, and measured only when every record is', () => {
    expect(publishStateOf(BENCHMARK_INPUT)).toBe('illustrative');
    const measured = citing(BENCHMARK_INPUT, MEASURED);
    expect(publishStateOf(measured)).toBe('measured');
    const mixed = { ...measured, provenances: [MEASURED, SKETCH] };
    const partly = editFirstSuite(mixed, (scores) =>
      scores.map((score) => ({ ...score, provenanceId: 'sketch' })));
    expect(publishStateOf(partly)).toBe('illustrative');
  });

  it('never opens a ledger while nothing claims to be measured', () => {
    const read = vi.fn(() => null);
    expect(assertMeasuredLedgers(BENCHMARK_INPUT, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('accepts a measured record whose ledger holds every score, line for line', () => {
    const measured = citing(BENCHMARK_INPUT, MEASURED);
    const wrapped = ledgerOf(measured)
      .split('\n')
      .map((line) => `- \`${line}\``)
      .join('\n');
    expect(assertMeasuredLedgers(measured, () => wrapped)).toEqual([]);
  });

  it('rejects a ledger that lacks one line, and a ledger that is not there', () => {
    const measured = citing(BENCHMARK_INPUT, MEASURED);
    const [firstLine, ...rest] = ledgerOf(measured).split('\n');
    if (!firstLine) throw new Error('the ledger is empty');
    expect(assertMeasuredLedgers(measured, () => rest.join('\n'))).toEqual([
      `provenance "run-1": docs/benchmarks/run-1.md has no line "${firstLine}"`,
    ]);
    expect(assertMeasuredLedgers(measured, () => null)).toEqual([
      'provenance "run-1": ledger docs/benchmarks/run-1.md is missing',
    ]);
  });

  it('checks the shipped data against the real file system', () => {
    const read = (evidence: string): string | null => {
      const file = path.join(root, evidence);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    };
    expect(assertMeasuredLedgers(BENCHMARK_INPUT, read)).toEqual([]);
  });
});

describe('AC-131: the headline is computed, not written', () => {
  const { suites, models } = BENCHMARK_INPUT;
  const EVOLVED = 'deepseek-flash-rsi';

  const evolvedScaled = (factor: number): BenchmarkInput =>
    editEverySuite(BENCHMARK_INPUT, (scores) =>
      scores.map((score) =>
        isModel(EVOLVED)(score) ? { ...score, value: score.value * factor } : score,
      ));

  it('says "near" for the shipped sample, and moves when the data moves', () => {
    expect(verdictOf(suites, models)).toBe('near');
    expect(verdictOf(evolvedScaled(0.85).suites, models)).toBe('behind');
    expect(verdictOf(evolvedScaled(1).suites, models)).toBe('near');
  });

  it('says "matches" only once the evolved score reaches 99 percent of the reference', () => {
    const levelled = editEverySuite(BENCHMARK_INPUT, (scores) => {
      const reference = scores.find(isModel('claude-opus-5-5'));
      return scores.map((score) => {
        if (!isModel(EVOLVED)(score) || !reference) return score;
        return { ...score, value: reference.value * 0.99 };
      });
    });
    expect(verdictOf(levelled.suites, models)).toBe('matches');
  });

  it('reports the gain of every suite and the mean a summary would quote', () => {
    expect(suites.map((suite) => gainOf(suite, models))).toEqual([15.5, 17.5, 15.5, 13.5, 11.5]);
    expect(meanGain(suites, models).toFixed(1)).toBe('14.7');
  });

  it('formats scores and signed deltas without the locale getting in the way', () => {
    expect(formatScore(77.5)).toBe('77.5');
    expect(formatScore(62)).toBe('62.0');
    expect(formatSigned(3.5)).toBe('+3.5');
    expect(formatSigned(-3.5)).toBe('-3.5');
    expect(formatSigned(0)).toBe('+0.0');
  });
});

/**
 * The three provenance keys. They may only be *named* by the view model: a component that spells
 * one out could switch the label itself, which is exactly the thing this mechanism forbids. The
 * unmeasured badge and its apology sentence are gone, so the list shrank from four to three.
 */
const DISCLOSURE_KEYS = [
  'landing.benchmarks.source.reference',
  'landing.benchmarks.source.measured',
  'landing.benchmarks.method.measured',
];

function landingSource(name: string): string {
  return fs.readFileSync(path.join(root, LANDING_DIR, name), 'utf8');
}

describe('AC-132: the disclosure cannot be bypassed by the component', () => {
  it('hands the section the reference label, and the measured pair once measured', () => {
    const sample = buildBenchmarkSection(BENCHMARK_INPUT, t);
    expect(sample.sourceKey).toBe('landing.benchmarks.source.reference');
    // Nothing is measured, so there is no measured note at all - not an empty one.
    expect(sample.methodKey).toBeNull();
    expect(sample.methodParams).toBeNull();
    expect(sample.measured).toBe(false);
    expect(sample.titleKey).toBe('landing.benchmarks.title.example');
    expect(sample.titleParams).toEqual({ model: 'deepseek-flash', reference: 'Claude Opus 5.5' });

    const measured = buildBenchmarkSection(citing(BENCHMARK_INPUT, MEASURED), t);
    expect(measured.measured).toBe(true);
    expect(measured.titleKey).toBe('landing.benchmarks.title.near');
    expect(measured.sourceKey).toBe('landing.benchmarks.source.measured');
    expect(measured.methodKey).toBe('landing.benchmarks.method.measured');
    expect(measured.methodParams).toEqual({
      date: '2026-12-01',
      harness: 'stub harness',
      samples: 3,
    });
  });

  it('lets the section render the label and the note only through the view model', () => {
    const section = landingSource('LandingBenchmarks.tsx');
    expect(section).toContain('t(section.sourceKey)');
    expect(section).toContain('section.methodKey !== null');
    for (const key of DISCLOSURE_KEYS) expect(section, key).not.toContain(key);
  });

  it('keeps those key names out of every landing file but the view model', () => {
    const files = fs
      .readdirSync(path.join(root, LANDING_DIR))
      .filter((name) => /\.tsx?$/.test(name));
    for (const key of DISCLOSURE_KEYS) {
      const holders = files.filter((name) => landingSource(name).includes(`'${key}'`));
      expect(holders, key).toEqual(['landing-benchmark-view.ts']);
    }
  });
});

describe('AC-133: the hero carries no score that has not been measured', () => {
  it('does not let the hero touch the benchmark modules at all', () => {
    const hero = landingSource('LandingHero.tsx');
    expect(hero).not.toMatch(/landing-benchmark/);
    expect(hero).not.toContain('formatScore');
    expect(hero).not.toContain('BENCHMARK_');
  });
});

describe('the view model the chart and the table render', () => {
  const section = buildBenchmarkSection(BENCHMARK_INPUT, t);

  it('puts every score on one shared axis that starts on a whole ten', () => {
    expect(section.chart.axis).toEqual({ min: 40, max: 100 });
    expect(section.chart.ticks.map((tick) => tick.value)).toEqual([40, 50, 60, 70, 80, 90, 100]);
    expect(section.chart.ticks.at(-1)?.at).toBe(1);
    expect(section.chart.caption).toBe(
      'The axis is the score, from 40 to 100. The vertical line is the score of '
        + 'Claude Opus 5.5; the hollow dots are other mainstream models.',
    );
  });

  it('gives each row its dumbbell, its reference tick and its rivals', () => {
    const [first] = section.chart.rows;
    expect(section.chart.rows).toHaveLength(5);
    expect(first?.base).toEqual({ value: 62, text: '62.0', at: expect.closeTo(22 / 60, 8) });
    expect(first?.ours).toEqual({ value: 77.5, text: '77.5', at: expect.closeTo(37.5 / 60, 8) });
    expect(first?.reference.at).toBeCloseTo(41 / 60, 8);
    expect(first?.rivals.map((rival) => rival.name)).toEqual([
      'Mainstream model A',
      'Mainstream model B',
    ]);
    expect(first?.gainText).toBe('up 15.5 pts');
  });

  it('names the roles next to the models they belong to, in either language', () => {
    expect(section.chart.legend).toEqual({
      base: 'Stock model (deepseek-flash)',
      ours: 'With RSI Evolution (deepseek-flash)',
      reference: 'Reference (Claude Opus 5.5)',
      competitor: 'Other mainstream models',
    });
    const zh = createTranslator('zh-CN').t;
    const translated = buildBenchmarkSection(BENCHMARK_INPUT, zh);
    expect(translated.chart.legend.ours).toBe('开启 RSI 后 (deepseek-flash)');
    expect(translated.chart.legend.competitor).toBe('其他主流模型');
    expect(translated.chart.rows[0]?.rivals[0]?.name).toBe('主流模型 A');
  });

  it('lists every score once, with the distance to the reference on the evolved column', () => {
    expect(section.table.columns.map((column) => column.name)).toEqual([
      'deepseek-flash',
      'deepseek-flash',
      'Claude Opus 5.5',
      'Mainstream model A',
      'Mainstream model B',
    ]);
    const [first, second] = section.table.rows;
    expect(first?.cells.map((cell) => cell.text)).toEqual(['62.0', '77.5', '81.0', '78.5', '74.0']);
    expect(first?.cells.map((cell) => cell.deltaText)).toEqual(['', '-3.5', '', '', '']);
    expect(second?.cells[1]?.deltaText).toBe('-3.5');
  });
});
