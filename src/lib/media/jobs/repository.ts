/**
 * Persistence of asynchronous generation jobs (`media_jobs`, spec §5.7.B, §8.9).
 *
 * Every state change here is a *conditional* `UPDATE ... WHERE status IN ('queued',
 * 'running')` whose `changes` count tells the caller whether it won. That is the whole
 * concurrency story: a late "download finished" can never overwrite a cancellation, and two
 * scheduler ticks can never both claim the same job, because the loser's `UPDATE` matches
 * nothing (RV-5).
 */

import { randomUUID } from 'node:crypto';
import { execute, queryAll, queryOne } from '@/lib/db';
import type { JobErrorCode, JobOrigin, JobPhase, JobStatus, MediaJobRow } from '../types';
import { LIVE_JOB_STATUSES } from '../types';

const LIVE_SQL = LIVE_JOB_STATUSES.map((status) => `'${status}'`).join(', ');
const DAY_MS = 86_400_000;

/** A job as it is first written, right after the upstream accepted the submission. */
export interface NewJob {
  capabilityId: string;
  providerId: string;
  credentialId: string;
  userId: string | null;
  apiKeyId: string | null;
  upstreamTaskId: string;
  model: string;
  /** Normalised parameters, already stripped of base64 and capped at 8 KiB by the caller. */
  paramsJson: string;
  deadlineAt: number;
  origin?: JobOrigin;
  now: number;
  /** First poll is due this long after creation. */
  firstPollDelayMs?: number;
}

/** Fetch one job row; `undefined` when it does not exist. */
export function getJob(id: string): MediaJobRow | undefined {
  return queryOne<MediaJobRow>('SELECT * FROM media_jobs WHERE id = ?', [id]);
}

/** Insert a queued job and return its id (a random UUID: the id is half a read credential). */
export function insertJob(job: NewJob): string {
  const id = randomUUID();
  execute(
    `INSERT INTO media_jobs
       (id, capability_id, provider_id, credential_id, user_id, api_key_id, status, phase,
        upstream_task_id, model, params_json, attempts, poll_count, next_poll_at,
        deadline_at, origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', 'queued', ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
    [
      id,
      job.capabilityId,
      job.providerId,
      job.credentialId,
      job.userId,
      job.apiKeyId,
      job.upstreamTaskId,
      job.model,
      job.paramsJson,
      job.now + (job.firstPollDelayMs ?? 2000),
      job.deadlineAt,
      job.origin ?? 'api',
      job.now,
      job.now,
    ],
  );
  return id;
}

/** Fields of a job that never got an upstream task id: a submission of unknown outcome. */
export interface FailedOnArrivalJob {
  capabilityId: string;
  providerId: string;
  credentialId: string | null;
  userId: string | null;
  apiKeyId: string | null;
  model: string;
  paramsJson: string;
  deadlineAt: number;
  errorCode: JobErrorCode;
  errorMessage: string;
  now: number;
}

/**
 * Record a submission whose outcome is unknown as an already-failed job.
 *
 * The create request left but no answer came back, so the upstream may have started (and be
 * billing) a task we have no id for. The job exists so the client sees an actionable failure
 * and the operator has a row to look at; it is never polled (no task id, no next poll).
 */
export function insertFailedJob(job: FailedOnArrivalJob): string {
  const id = randomUUID();
  execute(
    `INSERT INTO media_jobs
       (id, capability_id, provider_id, credential_id, user_id, api_key_id, status, phase,
        model, params_json, attempts, poll_count, deadline_at, error_code, error_message,
        origin, created_at, updated_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, 'failed', NULL, ?, ?, 1, 0, ?, ?, ?, 'api', ?, ?, ?)`,
    [
      id,
      job.capabilityId,
      job.providerId,
      job.credentialId,
      job.userId,
      job.apiKeyId,
      job.model,
      job.paramsJson,
      job.deadlineAt,
      job.errorCode,
      job.errorMessage,
      job.now,
      job.now,
      job.now,
    ],
  );
  return id;
}

/**
 * Take the lease on a due job.
 *
 * `SET next_poll_at = :lease` is what makes "single winner" true: the claim condition is
 * `next_poll_at <= now`, so a claim that did not push it into the future would match again on
 * the very next tick. A crashed worker simply lets the lease lapse (no recovery task).
 *
 * @returns true when this caller now owns the job.
 */
export function claimJob(id: string, now: number, leaseMs: number): boolean {
  const result = execute(
    `UPDATE media_jobs SET next_poll_at = ?, updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL}) AND next_poll_at <= ?`,
    [now + leaseMs, now, id, now],
  );
  return result.changes === 1;
}

/** Extend a held lease (the download phase outlives one poll). */
export function extendLease(id: string, now: number, leaseMs: number): void {
  execute(
    `UPDATE media_jobs SET next_poll_at = ?, updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [now + leaseMs, now, id],
  );
}

/** Ids of live jobs whose lease has lapsed, oldest first. */
export function listDueJobIds(now: number, limit: number): string[] {
  return queryAll<{ id: string }>(
    `SELECT id FROM media_jobs
      WHERE status IN (${LIVE_SQL}) AND next_poll_at IS NOT NULL AND next_poll_at <= ?
      ORDER BY next_poll_at ASC LIMIT ?`,
    [now, limit],
  ).map((row) => row.id);
}

/** True while any job is queued or running: the scheduler's heartbeat choice. */
export function hasLiveJobs(): boolean {
  const live = queryOne<{ n: number }>(
    `SELECT 1 AS n FROM media_jobs WHERE status IN (${LIVE_SQL}) LIMIT 1`,
  );
  return live !== undefined;
}

/**
 * Move live jobs past their local deadline to `expired`, a bounded batch per call.
 *
 * It runs at the start of every scheduler beat, independent of polling: a transition that
 * only happens when somebody asks leaves an unqueried job `running` forever and keeps the
 * heartbeat pinned at its fast rate (lesson L-9).
 *
 * @returns how many jobs were expired.
 */
export function expireOverdueJobs(now: number, limit = 50): number {
  const result = execute(
    `UPDATE media_jobs
        SET status = 'expired', phase = NULL, error_code = 'local_deadline_exceeded',
            error_message = 'the job did not finish before its deadline',
            finished_at = ?, updated_at = ?
      WHERE id IN (
        SELECT id FROM media_jobs WHERE status IN (${LIVE_SQL}) AND deadline_at < ? LIMIT ?
      ) AND status IN (${LIVE_SQL})`,
    [now, now, now, limit],
  );
  return result.changes;
}

/** Fields a poll may change on a live job. */
export interface ProgressPatch {
  status: Extract<JobStatus, 'queued' | 'running'>;
  phase: JobPhase;
  /** Next poll time; the lease is replaced by the real schedule. */
  nextPollAt: number;
  pollCount: number;
}

/**
 * Record one poll's outcome on a still-live job.
 *
 * @returns false when the job was finished meanwhile.
 */
export function saveProgress(id: string, patch: ProgressPatch, now: number): boolean {
  const result = execute(
    `UPDATE media_jobs
        SET status = ?, phase = ?, next_poll_at = ?, poll_count = ?, last_polled_at = ?,
            updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [patch.status, patch.phase, patch.nextPollAt, patch.pollCount, now, now, id],
  );
  return result.changes === 1;
}

/** A poll that failed transiently: nothing changes except the schedule (RV-5, table row). */
export function reschedulePoll(
  id: string,
  nextPollAt: number,
  pollCount: number,
  now: number,
): void {
  execute(
    `UPDATE media_jobs SET next_poll_at = ?, poll_count = ?, last_polled_at = ?, updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [nextPollAt, pollCount, now, now, id],
  );
}

/** Conditionally mark the start of the download phase. */
export function markDownloading(id: string, now: number): boolean {
  const result = execute(
    `UPDATE media_jobs SET status = 'running', phase = 'downloading', updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [now, id],
  );
  return result.changes === 1;
}

/**
 * Book a failed download attempt and schedule the next poll.
 *
 * `attempts` starts at 1 (the submission), so the number of failed downloads is
 * `attempts - 1` after the increment. The job stays in the `downloading` phase.
 *
 * @returns how many downloads have failed so far.
 */
export function recordDownloadFailure(id: string, nextPollAt: number, now: number): number {
  execute(
    `UPDATE media_jobs
        SET attempts = attempts + 1, next_poll_at = ?, updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [nextPollAt, now, id],
  );
  const row = queryOne<{ attempts: number }>('SELECT attempts FROM media_jobs WHERE id = ?', [id]);
  return row ? Number(row.attempts) - 1 : 0;
}

export interface JobFailure {
  status: Extract<JobStatus, 'failed' | 'expired' | 'cancelled'>;
  errorCode: JobErrorCode | null;
  errorMessage: string | null;
}

/** Finish a live job with a terminal non-success state. @returns false if it was not live. */
export function finishJob(id: string, outcome: JobFailure, now: number): boolean {
  const result = execute(
    `UPDATE media_jobs
        SET status = ?, phase = NULL, error_code = ?, error_message = ?, finished_at = ?,
            updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [outcome.status, outcome.errorCode, outcome.errorMessage, now, now, id],
  );
  return result.changes === 1;
}

/**
 * Mark a live job `succeeded` and attach its asset.
 *
 * Meant to run inside the same transaction that inserts the asset row (the `finalize` hook
 * of `store`): `false` rolls both back, so a completion that lost to a cancellation leaves
 * neither a row nor an orphan file.
 */
export function completeJob(id: string, assetId: string, now: number): boolean {
  const result = execute(
    `UPDATE media_jobs
        SET status = 'succeeded', phase = 'ready', asset_id = ?, finished_at = ?, updated_at = ?
      WHERE id = ? AND status IN (${LIVE_SQL})`,
    [assetId, now, now, id],
  );
  return result.changes === 1;
}

export interface ListJobsOptions {
  /** Only this account's jobs (the member view); omit for the admin view. */
  userId?: string;
  status?: string;
  capabilityId?: string;
  limit: number;
  /** Keyset cursor `<created_at>|<id>` from the previous page. */
  cursor?: string | null;
}

function parseJobCursor(cursor: string | null | undefined): { at: number; id: string } | null {
  if (!cursor) return null;
  const separator = cursor.indexOf('|');
  const at = Number.parseInt(cursor.slice(0, separator), 10);
  if (separator <= 0 || !Number.isFinite(at)) return null;
  return { at, id: cursor.slice(separator + 1) };
}

/** A page of jobs, newest first, plus the cursor of the next page (or `null`). */
export function listJobs(
  options: ListJobsOptions,
): { rows: MediaJobRow[]; nextCursor: string | null } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (options.userId) {
    conditions.push('user_id = ?');
    params.push(options.userId);
  }
  if (options.status) {
    conditions.push('status = ?');
    params.push(options.status);
  }
  if (options.capabilityId) {
    conditions.push('capability_id = ?');
    params.push(options.capabilityId);
  }
  const cursor = parseJobCursor(options.cursor);
  if (cursor) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.at, cursor.at, cursor.id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const found = queryAll<MediaJobRow>(
    `SELECT * FROM media_jobs ${where} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, options.limit + 1],
  );
  const hasMore = found.length > options.limit;
  const rows = hasMore ? found.slice(0, options.limit) : found;
  const last = rows[rows.length - 1];
  return { rows, nextCursor: hasMore && last ? `${last.created_at}|${last.id}` : null };
}

/** Delete finished jobs older than the retention window (hourly beat). */
export function pruneOldJobs(now: number, retentionDays: number): number {
  const result = execute(
    `DELETE FROM media_jobs
      WHERE status NOT IN (${LIVE_SQL}) AND COALESCE(finished_at, updated_at) < ?`,
    [now - retentionDays * DAY_MS],
  );
  return result.changes;
}
