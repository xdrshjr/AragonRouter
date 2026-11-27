/**
 * Media data that outlived its account (RT-2, spec section 16.4 W3-1).
 *
 * The media tables carry `user_id` without a foreign key, so deleting an account used to leave
 * its files on disk (outside every storage quota, because the quota is counted per account),
 * its live video jobs polled forever, and its quota overrides in the table for good. Two
 * entry points close that:
 *
 *  - `reclaimAccountMedia(id, { mode: 'now' })` runs when an administrator deletes the account;
 *  - `sweepOrphanedAccounts` runs on the hourly beat and cleans what earlier deletions left.
 *
 * The sweep only ever soft-deletes (`mode: 'grace'`): "the account is missing" can also mean
 * "an older copy of the users table was restored", and a soft delete keeps the files recoverable
 * for the purge grace period (R-31). Only the files are: live jobs are still cancelled and quota
 * overrides still deleted, because neither can be told apart from a settled one afterwards.
 */

import { execute, queryAll, queryOne } from '@/lib/db';
import { cancelJob } from '../jobs/cancel';
import { LIVE_JOB_STATUSES, type MediaAssetRow, type MediaCaller } from '../types';
import { isRegularFile } from './files';
import { absolutePathFor } from './paths';
import { deleteAssetNow } from './repository';

export type ReclaimMode = 'now' | 'grace';

export interface ReclaimReport {
  /** Asset rows taken away from the account. */
  assets: number;
  /** Files that existed before and were gone afterwards (`'now'` only). */
  filesRemoved: number;
  bytesFreed: number;
  jobsCancelled: number;
  jobsDeleted: number;
  quotaRows: number;
  /** Asset rows left for the hourly beat because the inline limit was reached. */
  deferred: number;
}

/** How the deletion of an account treats each place that stores its id. */
export type AccountReferenceDisposition = 'reclaimed' | 'revoked' | 'kept_for_audit' | 'cascade';

export interface AccountReference {
  table: string;
  column: string;
  disposition: AccountReferenceDisposition;
}

/**
 * Every column that holds an account id, and what happens to it. A structural test walks the
 * database schema and fails for a table that is missing here (L-19), so a new table cannot
 * forget the question "what happens when the account is deleted?".
 */
export const ACCOUNT_REFERENCES: readonly AccountReference[] = [
  { table: 'skill_installations', column: 'owner_user_id', disposition: 'cascade' },
  { table: 'user_sessions', column: 'user_id', disposition: 'cascade' },
  { table: 'api_keys', column: 'owner_user_id', disposition: 'revoked' },
  { table: 'request_logs', column: 'user_id', disposition: 'kept_for_audit' },
  { table: 'media_assets', column: 'user_id', disposition: 'reclaimed' },
  { table: 'media_jobs', column: 'user_id', disposition: 'reclaimed' },
  { table: 'capability_quotas', column: 'scope_id', disposition: 'reclaimed' },
  // Agent layer: a member's genes, memories and activity go with the account (foreign keys).
  { table: 'agent_user_prefs', column: 'user_id', disposition: 'cascade' },
  { table: 'agent_genes', column: 'user_id', disposition: 'cascade' },
  { table: 'agent_memories', column: 'user_id', disposition: 'cascade' },
  { table: 'agent_runs', column: 'user_id', disposition: 'cascade' },
  { table: 'agent_usage_daily', column: 'user_id', disposition: 'cascade' },
  // Graph workflows (spec GW §5): the member's graphs, their runs and their planning jobs go
  // with the account. `graph_usage_daily` deliberately has no account column at all, and
  // `graph_events` / `graph_run_steps` hold ids only - which is why neither appears here.
  { table: 'graph_workflows', column: 'owner_user_id', disposition: 'cascade' },
  { table: 'graph_runs', column: 'user_id', disposition: 'cascade' },
  { table: 'graph_plan_jobs', column: 'user_id', disposition: 'cascade' },
  // Subscription & billing: the current state goes with the account (`purgeAccountBilling`);
  // orders and events are financial / audit records and stay, with a username snapshot (B-12).
  { table: 'subscriptions', column: 'user_id', disposition: 'reclaimed' },
  { table: 'plan_usage', column: 'user_id', disposition: 'reclaimed' },
  { table: 'payment_orders', column: 'user_id', disposition: 'kept_for_audit' },
  { table: 'subscription_events', column: 'user_id', disposition: 'kept_for_audit' },
  // Platform skill library: a member's own skills and their import jobs go with the account
  // (`ON DELETE CASCADE`); the platform library has no owner at all, and the global usage
  // aggregates carry no account id, so nothing of another member is affected.
  { table: 'platform_skills', column: 'owner_user_id', disposition: 'cascade' },
  { table: 'skill_import_jobs', column: 'user_id', disposition: 'cascade' },
  // Request forensics (C-TRACE): a trace is evidence, so it goes with the account rather than
  // staying behind - `eraseTracesForUser()` is the purge step, and the retention sweep is the
  // backstop for rows written before that step existed (spec §9.4).
  { table: 'request_traces', column: 'user_id', disposition: 'cascade' },
];

/**
 * Most asset rows handled inside the administrator's own request. Each one takes a per-content
 * lock and an unlink, and the request has no deadline of its own; the rest is picked up by the
 * hourly beat, for which the (already deleted) account is an orphan. The figure is a guess at
 * "a few seconds", not a measurement.
 */
export const INLINE_RECLAIM_ASSET_LIMIT = 500;

/** Bounds one hourly beat's work; the accounts beyond it wait for the next hour. */
export const ORPHAN_SWEEP_BATCH = 20;

/** An internal caller that may cancel anyone's job; it is never exposed to a request. */
const RECLAIM_CALLER: MediaCaller = {
  via: 'session',
  userId: null,
  apiKeyId: null,
  tier: null,
  isAdmin: true,
  isUnscoped: true,
  key: 'system:reclaim',
};

function emptyReport(): ReclaimReport {
  return {
    assets: 0,
    filesRemoved: 0,
    bytesFreed: 0,
    jobsCancelled: 0,
    jobsDeleted: 0,
    quotaRows: 0,
    deferred: 0,
  };
}

function addReport(total: ReclaimReport, part: ReclaimReport): void {
  total.assets += part.assets;
  total.filesRemoved += part.filesRemoved;
  total.bytesFreed += part.bytesFreed;
  total.jobsCancelled += part.jobsCancelled;
  total.jobsDeleted += part.jobsDeleted;
  total.quotaRows += part.quotaRows;
  total.deferred += part.deferred;
}

function hasWork(report: ReclaimReport): boolean {
  return Object.values(report).some((count) => count > 0);
}

/** Live asset rows of one account, oldest first so a deferred remainder is the newest part. */
function listLiveAssetsOf(userId: string, limit: number): MediaAssetRow[] {
  return queryAll<MediaAssetRow>(
    `SELECT * FROM media_assets WHERE user_id = ? AND deleted_at IS NULL
     ORDER BY created_at ASC, id ASC LIMIT ?`,
    [userId, limit],
  );
}

function countLiveAssetsOf(userId: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM media_assets WHERE user_id = ? AND deleted_at IS NULL',
    [userId],
  );
  return row?.total ?? 0;
}

async function reclaimAssetsNow(
  userId: string,
  now: number,
  report: ReclaimReport,
): Promise<void> {
  const rows = listLiveAssetsOf(userId, INLINE_RECLAIM_ASSET_LIMIT);
  for (const row of rows) {
    const filePath = absolutePathFor(row.storage_path);
    const existedBefore = await isRegularFile(filePath);
    const outcome = await deleteAssetNow(row, now);
    if (outcome === 'deleted') report.assets += 1;
    const existsAfter = await isRegularFile(filePath);
    if (existedBefore && !existsAfter) {
      report.filesRemoved += 1;
      report.bytesFreed += row.bytes;
    }
  }
  report.deferred = countLiveAssetsOf(userId);
}

function softDeleteAssetsOf(userId: string, now: number, report: ReclaimReport): void {
  report.assets += execute(
    'UPDATE media_assets SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL',
    [now, userId],
  ).changes;
}

const LIVE_JOB_MARKS = LIVE_JOB_STATUSES.map(() => '?').join(', ');

function listLiveJobIdsOf(userId: string): string[] {
  return queryAll<{ id: string }>(
    `SELECT id FROM media_jobs WHERE user_id = ? AND status IN (${LIVE_JOB_MARKS}) ORDER BY id`,
    [userId, ...LIVE_JOB_STATUSES],
  ).map((row) => row.id);
}

function cancelLiveJobsOf(userId: string, now: number, report: ReclaimReport): void {
  for (const jobId of listLiveJobIdsOf(userId)) {
    try {
      cancelJob(RECLAIM_CALLER, jobId, now);
      report.jobsCancelled += 1;
    } catch (error) {
      // A job that finished between the listing and the cancel is already settled.
      console.warn(`[media] could not cancel job ${jobId} of a deleted account:`, error);
    }
  }
}

/** The prompts of a deleted member's jobs are personal data; with the account gone, drop them. */
function deleteJobsOf(userId: string, report: ReclaimReport): void {
  report.jobsDeleted += execute('DELETE FROM media_jobs WHERE user_id = ?', [userId]).changes;
}

function deleteQuotaRowsOf(userId: string, report: ReclaimReport): void {
  report.quotaRows += execute(
    `DELETE FROM capability_quotas WHERE
       (scope_type = 'user' AND scope_id = ?)
       OR (scope_type = 'key' AND scope_id IN
            (SELECT id FROM api_keys WHERE owner_user_id = ?))`,
    [userId, userId],
  ).changes;
}

/**
 * Take back everything the media plane holds for one account.
 *
 * `now` (the administrator deleting the account): each live asset goes through the same
 * delete as a member's own delete, so a file another account still references stays, and the
 * file goes with the last reference. `grace` (the hourly sweep): rows are only soft-deleted and
 * the existing purge removes the files after its grace period.
 */
export async function reclaimAccountMedia(
  userId: string,
  options: { mode: ReclaimMode; now?: number },
): Promise<ReclaimReport> {
  const { mode } = options;
  const now = options.now ?? Date.now();
  const report = emptyReport();
  // The database-only steps go first: a failing file removal below must not leave a deleted
  // member's prompts and quota overrides behind, and the hourly beat finds the assets it left.
  cancelLiveJobsOf(userId, now, report);
  if (mode === 'now') deleteJobsOf(userId, report);
  deleteQuotaRowsOf(userId, report);
  if (mode === 'now') await reclaimAssetsNow(userId, now, report);
  else softDeleteAssetsOf(userId, now, report);
  return report;
}

/**
 * Account ids that the media tables still reference although no such account exists.
 *
 * Only references a `grace` reclaim removes in one go count: live assets, live jobs and the
 * per-account quota rows. Terminal job rows are left to their own retention, so counting them
 * would select an account that was already reclaimed again every hour for a month (RX-2).
 *
 * @param limit most ids to return
 * @returns ids in ascending order, none of which is an existing account
 */
export function listOrphanAccountIds(limit: number): string[] {
  const rows = queryAll<{ id: string }>(
    `SELECT id FROM (
       SELECT user_id AS id FROM media_assets WHERE user_id IS NOT NULL AND deleted_at IS NULL
       UNION
       SELECT user_id FROM media_jobs
         WHERE user_id IS NOT NULL AND status IN (${LIVE_JOB_MARKS})
       UNION
       SELECT scope_id FROM capability_quotas WHERE scope_type = 'user'
     )
     WHERE id NOT IN (SELECT id FROM users)
     ORDER BY id ASC LIMIT ?`,
    [...LIVE_JOB_STATUSES, limit],
  );
  return rows.map((row) => row.id);
}

function hasAnyAccount(): boolean {
  return queryOne<{ id: string }>('SELECT id FROM users LIMIT 1') !== undefined;
}

/**
 * Reclaim a batch of orphan accounts (hourly beat).
 *
 * An empty users table means a fresh or damaged database, where "every account is missing" is
 * not evidence of anything, so nothing is touched.
 *
 * @returns the sum of what was reclaimed; a failure on one account is logged and does not stop
 *   the others
 */
export async function sweepOrphanedAccounts(now: number = Date.now()): Promise<ReclaimReport> {
  const total = emptyReport();
  if (!hasAnyAccount()) return total;
  for (const userId of listOrphanAccountIds(ORPHAN_SWEEP_BATCH)) {
    try {
      addReport(total, await reclaimAccountMedia(userId, { mode: 'grace', now }));
    } catch (error) {
      console.warn(`[media] could not reclaim the data of the missing account ${userId}:`, error);
    }
  }
  if (hasWork(total)) {
    console.info(
      `[media] reclaimed orphaned account data: ${total.assets} assets, ` +
        `${total.jobsCancelled} jobs cancelled, ${total.quotaRows} quota rows`,
    );
  }
  return total;
}
