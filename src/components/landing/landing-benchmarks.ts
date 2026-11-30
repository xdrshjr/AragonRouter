import type { MessageKey } from '@/i18n/types';

/**
 * The benchmark data the landing page shows, in one place.
 *
 * There is no measured benchmark run in this repository, so every number below is a **sample**
 * that exists to give the section its layout, and every sample points at the one
 * `illustrative` provenance record. The page cannot hide that: `landing-benchmark-view.ts`
 * chooses the badge and the method note from these records, and `LandingBenchmarks.tsx` is not
 * allowed to name those keys itself.
 *
 * To replace the samples with measurements (spec §5.2.6):
 *   1. record the run as a ledger, `docs/benchmarks/<run-id>.md`, one score per line in the form
 *      `<suiteId> <modelId> <value>`;
 *   2. add a provenance with `status: 'measured'` whose `evidence` is that path;
 *   3. point the scores at it, and run `npm test` - the ledger is read and matched line by line.
 * The badge, the method note and the headline all follow the data; no component changes.
 *
 * Field names are `name` / `metric` / `harness` / `evidence`, never `title` / `label` /
 * `description` / `hint`: `tests/ui/i18n-coverage.test.ts` treats those as copy positions.
 */

/** How one model relates to the story the section tells. */
export type BenchmarkRole = 'base' | 'ours' | 'reference' | 'competitor';

/** `measured` only when a run record in the repository backs every number. */
export type BenchmarkProvenanceStatus = 'measured' | 'illustrative';

export interface BenchmarkModel {
  /** Stable id, also the React key and the ledger's second column. */
  id: string;
  /** Proper noun, identical in both languages; `null` when `nameKey` supplies the name. */
  name: string | null;
  /** Dictionary key for a name that has to be translated: the neutral rivals. */
  nameKey: MessageKey | null;
  role: BenchmarkRole;
}

export interface BenchmarkScore {
  modelId: string;
  /** Points on the suite's own scale, `0..max`. */
  value: number;
  provenanceId: string;
}

export interface BenchmarkSuite {
  id: string;
  name: string;
  /** What the number counts, e.g. `resolved %`. */
  metric: string;
  max: number;
  scores: readonly BenchmarkScore[];
}

export interface BenchmarkProvenance {
  id: string;
  status: BenchmarkProvenanceStatus;
  /** ISO date of the run; null when illustrative. */
  runAt: string | null;
  /** Harness and settings, or `vendor-published` for numbers quoted from a model card. */
  harness: string | null;
  /** Runs per suite; null when the number was not produced by this project. */
  samples: number | null;
  /** Repository-relative path of the run ledger, e.g. `docs/benchmarks/rsi-2026-12.md`. */
  evidence: string | null;
}

export interface BenchmarkInput {
  suites: readonly BenchmarkSuite[];
  models: readonly BenchmarkModel[];
  provenances: readonly BenchmarkProvenance[];
}

/** SAMPLE VALUES - NOT MEASUREMENTS. Replace them and flip the provenance; see the module note. */
export const BENCHMARK_PROVENANCES: readonly BenchmarkProvenance[] = [
  {
    id: 'illustrative',
    status: 'illustrative',
    runAt: null,
    harness: null,
    samples: null,
    evidence: null,
  },
];

export const BENCHMARK_MODELS: readonly BenchmarkModel[] = [
  { id: 'deepseek-flash', name: 'deepseek-flash', nameKey: null, role: 'base' },
  { id: 'deepseek-flash-rsi', name: 'deepseek-flash', nameKey: null, role: 'ours' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', nameKey: null, role: 'reference' },
  // Neutral on purpose: an unmeasured number is not pinned to a real product's name.
  { id: 'rival-a', name: null, nameKey: 'landing.benchmarks.rival.a', role: 'competitor' },
  { id: 'rival-b', name: null, nameKey: 'landing.benchmarks.rival.b', role: 'competitor' },
];

const sample = (modelId: string, value: number): BenchmarkScore => ({
  modelId,
  value,
  provenanceId: 'illustrative',
});

const scores = (
  base: number,
  ours: number,
  reference: number,
  rivalA: number,
  rivalB: number,
): readonly BenchmarkScore[] => [
  sample('deepseek-flash', base),
  sample('deepseek-flash-rsi', ours),
  sample('claude-opus-5-5', reference),
  sample('rival-a', rivalA),
  sample('rival-b', rivalB),
];

export const BENCHMARK_SUITES: readonly BenchmarkSuite[] = [
  {
    id: 'swe-bench-verified',
    name: 'SWE-bench Verified',
    metric: 'resolved %',
    max: 100,
    scores: scores(62.0, 77.5, 81.0, 78.5, 74.0),
  },
  {
    id: 'terminal-bench',
    name: 'Terminal-Bench',
    metric: 'accuracy %',
    max: 100,
    scores: scores(48.5, 66.0, 69.5, 64.0, 58.5),
  },
  {
    id: 'tau2-bench',
    name: 'τ²-bench',
    metric: 'success %',
    max: 100,
    scores: scores(59.0, 74.5, 78.0, 72.5, 69.0),
  },
  {
    id: 'gpqa-diamond',
    name: 'GPQA Diamond',
    metric: 'accuracy %',
    max: 100,
    scores: scores(71.0, 84.5, 87.5, 86.0, 83.5),
  },
  {
    id: 'livecodebench',
    name: 'LiveCodeBench',
    metric: 'pass@1 %',
    max: 100,
    scores: scores(76.5, 88.0, 90.5, 89.0, 85.0),
  },
];

/** What the page renders, as one value: the only export the server component needs. */
export const BENCHMARK_INPUT: BenchmarkInput = {
  suites: BENCHMARK_SUITES,
  models: BENCHMARK_MODELS,
  provenances: BENCHMARK_PROVENANCES,
};
