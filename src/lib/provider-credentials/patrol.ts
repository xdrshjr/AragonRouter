import { execute, queryAll, queryOne } from '@/lib/db';
import { getCredentialPatrolInferenceMode } from '@/lib/env';
import type { PatrolSummary } from '@/lib/types';
import { redactSecrets } from '@/lib/upstream';
import { SYSTEM_ACTORS, appendCredentialEvent } from './events';
import { parsePatrolSummary } from './patrol-state';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { EgressError, type EgressAttempt } from '@/lib/egress/types';
import { isProbeRunning, probeCredential, type ProbeOptions } from './probe';
import { getCredentialRow } from './repository';
import {
  CredentialConflictError,
  CredentialNotFoundError,
  PATROL_BATCH,
  PATROL_GLOBAL_CONCURRENCY,
  PATROL_SWEEP_SLOTS,
  PATROL_TICK_BUDGET_MS,
} from './validation';

const MINUTE_MS = 60_000;
/** A probe answered with one of these says the provider has no `/v1/models`. */
const INCONCLUSIVE_STATUSES: readonly number[] = [404, 405, 501];
/** Rounds that must all be inconclusive before a provider is written off. */
const UNSUPPORTED_MIN_PROBED = 3;
const OBSERVATION_HEALTH: readonly string[] = ['invalid', 'exhausted'];

export interface PatrolOptions extends ProbeOptions {
  now?: number;
  /** Probes in flight at once, across all providers (default 3). */
  concurrency?: number;
  /** After this long no new probe starts; the rest waits for the next round. */
  budgetMs?: number;
}

interface DueProvider {
  id: string;
  patrol_interval_min: number;
  auto_disable_after: number;
  patrol_last_summary: string | null;
}

interface TargetRow {
  id: string;
  health: string;
  last_checked_at: number | null;
  last_status: number | null;
}

/**
 * Which keys the next round checks, at most {@link PATROL_BATCH}.
 *
 * Two quotas keep one kind of key from starving the other: *review* (keys last seen as
 * `invalid`/`exhausted`, oldest check first, up to batch - sweep slots) lets a bad key
 * recover without a real user paying for the attempt; *sweep* (never-checked keys, then
 * the stalest check, at least {@link PATROL_SWEEP_SLOTS}) notices a good key going bad.
 * Only enabled, unexpired keys whose cooldown is over and that nobody is testing qualify.
 */
export function pickPatrolTargets(
  providerId: string,
  now: number = Date.now(),
  options: { retryInconclusive?: boolean } = {},
): string[] {
  const rows = queryAll<TargetRow>(
    `SELECT id, health, last_checked_at, last_status FROM provider_credentials
      WHERE provider_id = ? AND enabled = 1
        AND (expires_at IS NULL OR expires_at > ?)
        AND (cooldown_until IS NULL OR cooldown_until <= ?)
      ORDER BY last_checked_at IS NOT NULL, last_checked_at ASC, position ASC, id ASC`,
    [providerId, now, now],
  );
  // A key whose last probe said "cannot tell" stays out until someone asks again.
  const skipsInconclusive = !options.retryInconclusive;
  const eligible = rows.filter(
    (row) =>
      !isProbeRunning(row.id) &&
      !(skipsInconclusive && INCONCLUSIVE_STATUSES.includes(Number(row.last_status ?? 0))),
  );
  const review = eligible.filter((row) => OBSERVATION_HEALTH.includes(row.health));
  const sweep = eligible
    .filter((row) => !OBSERVATION_HEALTH.includes(row.health))
    .sort((a, b) => Number(b.health === 'unknown') - Number(a.health === 'unknown'));
  const reviewTake = Math.min(review.length, PATROL_BATCH - PATROL_SWEEP_SLOTS);
  const sweepTake = Math.min(sweep.length, PATROL_BATCH - reviewTake);
  const spare = PATROL_BATCH - reviewTake - sweepTake;
  const extraReview = Math.min(review.length - reviewTake, spare);
  const picked = [
    ...review.slice(0, reviewTake + extraReview),
    ...sweep.slice(0, sweepTake),
  ];
  return picked.map((row) => row.id);
}

interface Round {
  providerId: string;
  autoDisableAfter: number;
  targets: string[];
  summary: PatrolSummary;
  /** Outcomes that were not `inconclusive`, to judge `unsupported`. */
  decisive: number;
  /** Targets left for the next round because the time budget ran out. */
  skipped: number;
}

function emptySummary(): PatrolSummary {
  return { checked: 0, ok: 0, failed: 0, inconclusive: 0, autoDisabled: 0 };
}

/**
 * Take a provider's round before probing anything. The conditional UPDATE is the lock:
 * a second tick (or a second process) finds the timestamp already moved and skips.
 */
function claimRound(providerId: string, now: number, intervalMin: number | null): boolean {
  const sql =
    intervalMin === null
      ? 'UPDATE providers SET patrol_last_run_at = ? WHERE id = ?'
      : `UPDATE providers SET patrol_last_run_at = ?
          WHERE id = ? AND (patrol_last_run_at IS NULL OR patrol_last_run_at <= ?)`;
  const params: (string | number)[] = [now, providerId];
  if (intervalMin !== null) params.push(now - intervalMin * MINUTE_MS);
  return execute(sql, params).changes > 0;
}

function dueProviders(now: number): DueProvider[] {
  const rows = queryAll<DueProvider & { patrol_last_run_at: number | null }>(
    `SELECT id, patrol_interval_min, auto_disable_after, patrol_last_summary, patrol_last_run_at
       FROM providers
      WHERE patrol_enabled = 1 AND enabled = 1
        AND (patrol_last_run_at IS NULL OR patrol_last_run_at <= ? - patrol_interval_min * ?)
      ORDER BY patrol_last_run_at IS NOT NULL, patrol_last_run_at ASC, id ASC`,
    [now, MINUTE_MS],
  );
  return rows.filter((row) => parsePatrolSummary(row.patrol_last_summary)?.unsupported !== true);
}

function stillProbeable(providerId: string, credentialId: string, now: number): boolean {
  const row = getCredentialRow(providerId, credentialId);
  if (!row || Number(row.enabled) !== 1) return false;
  return row.expires_at === null || Number(row.expires_at) > now;
}

function disableIfStreakReached(round: Round, credentialId: string, now: number): void {
  if (round.autoDisableAfter <= 0) return;
  const row = getCredentialRow(round.providerId, credentialId);
  if (!row || Number(row.enabled) !== 1) return;
  const streak = Number(row.patrol_invalid_streak);
  if (streak < round.autoDisableAfter) return;
  execute('UPDATE provider_credentials SET enabled = 0, updated_at = ? WHERE id = ?', [
    now,
    credentialId,
  ]);
  round.summary.autoDisabled += 1;
  appendCredentialEvent({
    providerId: round.providerId,
    credentialId,
    label: row.label,
    kind: 'auto_disabled',
    detail: `${streak} consecutive invalid checks`,
    actor: SYSTEM_ACTORS.patrol,
    now,
  });
}

async function probeTarget(round: Round, credentialId: string, options: PatrolOptions) {
  const now = options.now ?? Date.now();
  if (!stillProbeable(round.providerId, credentialId, now)) return;
  let egress: EgressAttempt;
  try {
    // A patrol leaves where the traffic leaves, so "healthy" means healthy on that path.
    egress = resolveEgressPlan(round.providerId).attemptAt(0);
  } catch (error) {
    // An empty pool with fallback off: skip the round rather than blame every key for it.
    if (error instanceof EgressError) return;
    throw error;
  }
  try {
    const result = await probeCredential(round.providerId, credentialId, {
      fetchImpl: options.fetchImpl,
      actor: SYSTEM_ACTORS.patrol,
      egress,
      // The patrol keeps the real-call leg by default (without it the patrol would read a
      // key with an empty balance back as healthy), and this switch is how an operator
      // trades that for coverage inside the tick budget.
      inference: getCredentialPatrolInferenceMode() === 'on',
    });
    round.summary.checked += 1;
    if (result.inconclusive) round.summary.inconclusive += 1;
    else if (result.ok) round.summary.ok += 1;
    else round.summary.failed += 1;
    if (!result.inconclusive) round.decisive += 1;
    disableIfStreakReached(round, credentialId, options.now ?? Date.now());
  } catch (error) {
    // Deleted or tested by someone else in the meantime: not this round's concern.
    const benign =
      error instanceof CredentialNotFoundError || error instanceof CredentialConflictError;
    if (!benign) throw error;
  }
}

interface Task {
  round: Round;
  run: () => Promise<void>;
}

/** Run `tasks` with at most `width` in flight; after `deadline` the rest is skipped. */
async function runBounded(tasks: readonly Task[], width: number, deadline: number): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const task = tasks[next] as Task;
      next += 1;
      if (Date.now() > deadline) {
        task.round.skipped += 1;
        continue;
      }
      await task.run();
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, tasks.length) }, worker));
}

function writeSummary(round: Round): void {
  const { summary } = round;
  if (round.skipped > 0) summary.partial = true;
  if (summary.checked >= UNSUPPORTED_MIN_PROBED && round.decisive === 0) summary.unsupported = true;
  execute('UPDATE providers SET patrol_last_summary = ? WHERE id = ?', [
    JSON.stringify(summary),
    round.providerId,
  ]);
}

async function runRounds(rounds: Round[], options: PatrolOptions): Promise<void> {
  const deadline = Date.now() + (options.budgetMs ?? PATROL_TICK_BUDGET_MS);
  const tasks = rounds.flatMap((round) =>
    round.targets.map((credentialId): Task => ({
      round,
      run: async (): Promise<void> => {
        try {
          await probeTarget(round, credentialId, options);
        } catch (error) {
          console.error('[patrol] probe failed:', redactSecrets(String(error), []));
        }
      },
    })),
  );
  await runBounded(tasks, options.concurrency ?? PATROL_GLOBAL_CONCURRENCY, deadline);
  for (const round of rounds) writeSummary(round);
}

function makeRound(
  providerId: string,
  autoDisableAfter: number,
  now: number,
  retryInconclusive = false,
): Round {
  return {
    providerId,
    autoDisableAfter,
    targets: pickPatrolTargets(providerId, now, { retryInconclusive }),
    summary: emptySummary(),
    decisive: 0,
    skipped: 0,
  };
}

const RUNNING_KEY = Symbol.for('aragon.credentialPatrolRunning');

function runningProviders(): Set<string> {
  const holder = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  let set = holder[RUNNING_KEY];
  if (!set) {
    set = new Set();
    holder[RUNNING_KEY] = set;
  }
  return set;
}

/**
 * One scheduler heartbeat: check every provider that is due.
 *
 * Each due provider is claimed first (see {@link claimRound}), then its keys are probed
 * with a global concurrency cap and a time budget. A provider that cannot be claimed is
 * someone else's round. Never throws for a single failing probe.
 *
 * @returns the summaries by provider id, for the providers this call actually ran.
 */
export async function runPatrolTick(
  options: PatrolOptions = {},
): Promise<Map<string, PatrolSummary>> {
  const now = options.now ?? Date.now();
  const running = runningProviders();
  const rounds: Round[] = [];
  for (const provider of dueProviders(now)) {
    if (running.has(provider.id)) continue;
    if (!claimRound(provider.id, now, provider.patrol_interval_min)) continue;
    rounds.push(makeRound(provider.id, provider.auto_disable_after, now));
  }
  rounds.forEach((round) => running.add(round.providerId));
  try {
    await runRounds(rounds, options);
  } finally {
    rounds.forEach((round) => running.delete(round.providerId));
  }
  return new Map(rounds.map((round) => [round.providerId, round.summary]));
}

/**
 * "Run patrol now": one provider, regardless of its interval, switch and `unsupported`
 * verdict, but within the same batch and concurrency limits.
 *
 * @throws CredentialNotFoundError for an unknown provider.
 * @throws CredentialConflictError when that provider's patrol is already running.
 */
export async function runPatrolNow(
  providerId: string,
  options: PatrolOptions = {},
): Promise<PatrolSummary> {
  const row = queryOne<{ auto_disable_after: number }>(
    'SELECT auto_disable_after FROM providers WHERE id = ?',
    [providerId],
  );
  if (!row) throw new CredentialNotFoundError('provider not found');
  const running = runningProviders();
  if (running.has(providerId)) {
    throw new CredentialConflictError('a patrol for this provider is already running');
  }
  running.add(providerId);
  try {
    const now = options.now ?? Date.now();
    claimRound(providerId, now, null);
    const round = makeRound(providerId, Number(row.auto_disable_after), now, true);
    await runRounds([round], options);
    return round.summary;
  } finally {
    running.delete(providerId);
  }
}
