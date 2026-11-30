import type {
  BenchmarkInput,
  BenchmarkModel,
  BenchmarkProvenance,
  BenchmarkRole,
  BenchmarkSuite,
} from '@/components/landing/landing-benchmarks';

/**
 * Arithmetic on the benchmark data: gains, the ratio to the reference, the verdict the headline
 * is allowed to state, the publish state, validation and the ledger check.
 *
 * Pure functions, no React, no I/O. `validateBenchmarks` and `assertMeasuredLedgers` are called
 * from the test suite only: the data is source in this repository, so it is checked once at the
 * boundary (in `npm test`) and trusted everywhere else, as the project's convention asks.
 *
 * Only types are imported from the data module, on purpose: the chart island needs
 * `formatScore`, and a value import would ship every score to the browser.
 */

/** Fewer suites than this and the page may not say "on N mainstream benchmarks". */
export const MIN_BENCHMARK_SUITES = 4;

/** Mean `ours / reference` at or above this: the headline may say "matches". */
export const MATCH_RATIO = 0.98;
/** At or above this (and below MATCH_RATIO): "close to". Below it: "benchmarked against". */
export const NEAR_RATIO = 0.92;

export type BenchmarkVerdict = 'matches' | 'near' | 'behind';
export type BenchmarkPublishState = 'measured' | 'illustrative';

const SOLE_ROLES: readonly BenchmarkRole[] = ['base', 'ours', 'reference'];

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** The score of the one model playing `role` in a suite. Throws when the data has none. */
export function scoreOf(
  suite: BenchmarkSuite,
  role: BenchmarkRole,
  models: readonly BenchmarkModel[],
): number {
  const model = models.find((entry) => entry.role === role);
  const score = model ? suite.scores.find((entry) => entry.modelId === model.id) : undefined;
  if (!score) {
    throw new Error(`benchmark suite "${suite.id}" has no score for the "${role}" model`);
  }
  return score.value;
}

/** The score one model was given in a suite. Throws when the data has none. */
export function scoreFor(suite: BenchmarkSuite, modelId: string): number {
  const score = suite.scores.find((entry) => entry.modelId === modelId);
  if (!score) {
    throw new Error(`benchmark suite "${suite.id}" has no score for the model "${modelId}"`);
  }
  return score.value;
}

/** How many points evolution added on one suite: the evolved score minus the stock one. */
export function gainOf(suite: BenchmarkSuite, models: readonly BenchmarkModel[]): number {
  return scoreOf(suite, 'ours', models) - scoreOf(suite, 'base', models);
}

export function meanGain(
  suites: readonly BenchmarkSuite[],
  models: readonly BenchmarkModel[],
): number {
  return mean(suites.map((suite) => gainOf(suite, models)));
}

export function referenceRatio(
  suite: BenchmarkSuite,
  models: readonly BenchmarkModel[],
): number {
  return scoreOf(suite, 'ours', models) / scoreOf(suite, 'reference', models);
}

/** What the headline may claim, decided by the mean ratio to the reference - never by a person. */
export function verdictOf(
  suites: readonly BenchmarkSuite[],
  models: readonly BenchmarkModel[],
): BenchmarkVerdict {
  const ratio = mean(suites.map((suite) => referenceRatio(suite, models)));
  if (ratio >= MATCH_RATIO) return 'matches';
  return ratio >= NEAR_RATIO ? 'near' : 'behind';
}

/** `measured` only when every provenance a score points at is `measured`. */
export function publishStateOf(input: BenchmarkInput): BenchmarkPublishState {
  const cited = input.suites.flatMap((suite) => suite.scores.map((score) => score.provenanceId));
  const referenced = new Set(cited);
  const states = input.provenances.filter((entry) => referenced.has(entry.id));
  const allMeasured = states.length > 0 && states.every((entry) => entry.status === 'measured');
  return allMeasured ? 'measured' : 'illustrative';
}

/** One decimal, never `Intl`: the server, the client and the ledger have to agree byte for byte. */
export function formatScore(value: number): string {
  return value.toFixed(1);
}

/** `+3.5` / `-3.5`, with an ASCII hyphen so the ledger and the page stay comparable. */
export function formatSigned(value: number): string {
  return `${value < 0 ? '-' : '+'}${Math.abs(value).toFixed(1)}`;
}

interface IdEntry {
  id: string;
}

function indexById<T extends IdEntry>(entries: readonly T[], problems: string[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const entry of entries) {
    if (index.has(entry.id)) problems.push(`duplicate id "${entry.id}"`);
    index.set(entry.id, entry);
  }
  return index;
}

function validateSuite(
  suite: BenchmarkSuite,
  lookup: { models: Map<string, BenchmarkModel>; provenances: Set<string>; ceiling: number },
  problems: string[],
): void {
  const tally: Record<BenchmarkRole, number> = { base: 0, ours: 0, reference: 0, competitor: 0 };
  if (suite.max !== lookup.ceiling) {
    problems.push(`suite "${suite.id}" has max ${suite.max}; every suite must share one ceiling`);
  }
  for (const score of suite.scores) {
    const model = lookup.models.get(score.modelId);
    if (!model) {
      problems.push(`suite "${suite.id}": score for the unknown model "${score.modelId}"`);
      continue;
    }
    tally[model.role] += 1;
    if (score.value < 0 || score.value > suite.max) {
      problems.push(
        `suite "${suite.id}": ${score.value} for "${model.id}" is outside 0..${suite.max}`,
      );
    }
    if (!lookup.provenances.has(score.provenanceId)) {
      problems.push(
        `suite "${suite.id}": score for "${model.id}" cites an unknown provenance `
          + `"${score.provenanceId}"`,
      );
    }
  }
  for (const role of SOLE_ROLES) {
    if (tally[role] !== 1) {
      problems.push(`suite "${suite.id}": ${tally[role]} ${role} scores, exactly one required`);
    }
  }
  if (tally.competitor < 1) problems.push(`suite "${suite.id}": no competitor score`);
  if (tally.reference === 1 && scoreOf(suite, 'reference', [...lookup.models.values()]) <= 0) {
    problems.push(`suite "${suite.id}": the reference score must be above zero`);
  }
}

/** Every rule the data has to satisfy, as a list of problems; an empty list means valid. */
export function validateBenchmarks(input: BenchmarkInput): string[] {
  const problems: string[] = [];
  const { suites, models, provenances } = input;
  if (suites.length < MIN_BENCHMARK_SUITES) {
    problems.push(`${suites.length} suites, fewer than the ${MIN_BENCHMARK_SUITES} required`);
  }
  const modelIndex = indexById(models, problems);
  indexById(provenances, problems);
  indexById(suites, problems);
  const lookup = {
    models: modelIndex,
    provenances: new Set(provenances.map((entry) => entry.id)),
    ceiling: suites[0]?.max ?? 0,
  };
  for (const suite of suites) validateSuite(suite, lookup, problems);
  for (const model of models) {
    const scored = suites.some((suite) => suite.scores.some((score) => score.modelId === model.id));
    if (!scored) problems.push(`model "${model.id}" has no score in any suite`);
  }
  for (const provenance of provenances) {
    if (provenance.status !== 'measured') continue;
    for (const field of ['runAt', 'harness', 'evidence'] as const) {
      if (!provenance[field]) {
        problems.push(`provenance "${provenance.id}" is measured but has no ${field}`);
      }
    }
  }
  return problems;
}

/** Reads one ledger, or returns null when it does not exist. Injected so the check stays pure. */
export type LedgerReader = (evidence: string) => string | null;

/**
 * Whether a ledger carries one score line. A line counts when, stripped of an optional list
 * marker and an optional pair of backticks, it *is* the line - nothing more on it.
 */
function ledgerHasLine(ledger: string, line: string): boolean {
  const literal = line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^\\s*(?:[-*]|\\d+\\.)?\\s*\`?${literal}\`?\\s*$`, 'm');
  return pattern.test(ledger);
}

/**
 * Every score backed by a `measured` provenance must appear, line for line, in its ledger.
 *
 * The line is `<suiteId> <modelId> <value>` with the value as the page prints it, on a line of
 * its own. A number that cannot be found there is not a measurement. A missing ledger is
 * reported once per provenance rather than once per score.
 */
export function assertMeasuredLedgers(input: BenchmarkInput, read: LedgerReader): string[] {
  const problems: string[] = [];
  const missing = new Set<string>();
  const entries = input.provenances.map((entry) => [entry.id, entry] as const);
  const byId = new Map<string, BenchmarkProvenance>(entries);
  for (const suite of input.suites) {
    for (const score of suite.scores) {
      const provenance = byId.get(score.provenanceId);
      if (!provenance || provenance.status !== 'measured' || !provenance.evidence) continue;
      const ledger = read(provenance.evidence);
      if (ledger === null) {
        if (!missing.has(provenance.id)) {
          missing.add(provenance.id);
          problems.push(`provenance "${provenance.id}": ledger ${provenance.evidence} is missing`);
        }
        continue;
      }
      const line = `${suite.id} ${score.modelId} ${formatScore(score.value)}`;
      if (!ledgerHasLine(ledger, line)) {
        const quoted = `"${line}"`;
        problems.push(
          `provenance "${provenance.id}": ${provenance.evidence} has no line ${quoted}`,
        );
      }
    }
  }
  return problems;
}
