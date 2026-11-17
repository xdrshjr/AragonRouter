/**
 * The in-process job scheduler (spec §5.7.B).
 *
 * A `setTimeout` chain on `globalThis` (so a bundler that duplicates this module still has
 * one scheduler) that never keeps the process alive. Each beat:
 *
 *   1. expires jobs past their deadline (bounded, independent of polling - lesson L-9);
 *   2. claims due jobs and polls them, at most `POLL_CONCURRENCY` at a time;
 *   3. once an hour prunes expired assets, reclaims the data of accounts that no longer exist,
 *      and prunes finished jobs, stale quota rows and the event timeline.
 *
 * The beat is 2 s while a job is live and 30 s when idle. A standby host runs with
 * `MEDIA_JOBS=off`; a second scheduler would poll and download the same jobs twice.
 *
 * A beat awaits every download it started, so one slow file delays the next beat. That is an
 * accepted limit (D-22); a beat that took over a minute is logged so the limit is observable
 * and the day it starts to hurt is not discovered from a user's complaint (RW-10).
 */

import {
  getMediaJobPollIntervalMs,
  getMediaJobRetentionDays,
  getMediaJobsMode,
} from '@/lib/env';
import { sweepOrphanedAccounts } from '../assets/orphans';
import { purgeExpiredAssets } from '../assets/purge';
import { pruneAllCapabilityEvents } from '../credentials/events';
import { pruneQuotaRows } from '../quota';
import { expireOverdueJobs, hasLiveJobs, listDueJobIds, pruneOldJobs } from './repository';
import { pollJobIfDue } from './worker';

const IDLE_BEAT_MS = 30_000;
const HOUSEKEEPING_INTERVAL_MS = 3_600_000;
const POLL_CONCURRENCY = 4;
const EXPIRE_BATCH = 50;
/** A beat longer than this logs a warning; the schedule itself does not change. */
export const SLOW_BEAT_MS = 60_000;

interface SchedulerState {
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  lastHousekeepingAt: number;
}

const GLOBAL_KEY = '__aragonMediaJobScheduler';

function stateOf(): SchedulerState {
  const holder = globalThis as unknown as Record<string, SchedulerState | undefined>;
  holder[GLOBAL_KEY] ??= { timer: null, running: false, lastHousekeepingAt: 0 };
  return holder[GLOBAL_KEY];
}

/**
 * Run the hourly clean-ups; a failure in one must not stop the others. Each step is awaited:
 * the purge is asynchronous, and a rejection nobody awaits is an unhandled rejection, which
 * ends a Node process.
 */
async function runHousekeeping(now: number): Promise<void> {
  const steps: Array<[string, () => unknown]> = [
    ['purge assets', () => purgeExpiredAssets({ now })],
    // After the purge on purpose: rows soft-deleted here start their grace period next hour.
    ['reclaim orphaned accounts', () => sweepOrphanedAccounts(now)],
    ['prune jobs', () => pruneOldJobs(now, getMediaJobRetentionDays())],
    ['prune quotas', () => pruneQuotaRows(now)],
    ['prune events', () => pruneAllCapabilityEvents(now)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      console.warn(`[media] housekeeping step "${name}" failed:`, error);
    }
  }
}

/**
 * One beat. Exported so tests can drive the scheduler without timers.
 *
 * `now` is the beat's logical time; `clock` measures how long the beat really took, and is
 * separate so a test can make a beat look slow without waiting for it.
 */
export async function runSchedulerBeat(
  now: number = Date.now(),
  clock: () => number = Date.now,
): Promise<void> {
  const state = stateOf();
  const startedAt = clock();
  expireOverdueJobs(now, EXPIRE_BATCH);
  const due = listDueJobIds(now, POLL_CONCURRENCY);
  const results = await Promise.allSettled(due.map((id) => pollJobIfDue(id)));
  for (const result of results) {
    if (result.status === 'rejected') console.warn('[media] job poll failed:', result.reason);
  }
  const tookMs = clock() - startedAt;
  if (tookMs > SLOW_BEAT_MS) {
    console.warn(`[media-jobs] tick took ${tookMs} ms (${due.length} jobs)`);
  }
  if (now - state.lastHousekeepingAt >= HOUSEKEEPING_INTERVAL_MS) {
    state.lastHousekeepingAt = now;
    await runHousekeeping(now);
  }
}

function scheduleNext(state: SchedulerState): void {
  let delay = IDLE_BEAT_MS;
  try {
    if (hasLiveJobs()) delay = getMediaJobPollIntervalMs();
  } catch (error) {
    // A failed read must not end the timer chain: `running` would stay true and nothing
    // could ever start the scheduler again. Fall back to the idle beat and look again.
    console.warn('[media] could not read the scheduler state, retrying on the idle beat:', error);
  }
  state.timer = setTimeout(() => void beat(state), delay);
  state.timer.unref();
}

async function beat(state: SchedulerState): Promise<void> {
  if (!state.running) return;
  try {
    await runSchedulerBeat();
  } catch (error) {
    // The scheduler must outlive any single bad beat.
    console.warn('[media] scheduler beat failed:', error);
  }
  if (state.running) scheduleNext(state);
}

/**
 * Start the scheduler once per process. A no-op when `MEDIA_JOBS=off` or when already running.
 *
 * @returns true when this call started it.
 */
export function startMediaJobScheduler(): boolean {
  if (getMediaJobsMode() === 'off') return false;
  const state = stateOf();
  if (state.running) return false;
  state.running = true;
  state.lastHousekeepingAt = Date.now();
  scheduleNext(state);
  return true;
}

/** Stop the scheduler (tests and graceful shutdown). */
export function stopMediaJobScheduler(): void {
  const state = stateOf();
  state.running = false;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}
