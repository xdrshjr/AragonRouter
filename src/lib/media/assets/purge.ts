/**
 * Retention and physical removal of assets (spec §5.8.2).
 *
 * Two steps with a grace period between them: a row past its `expires_at` is first
 * soft-deleted (invisible, recoverable by an operator), and only `MEDIA_PURGE_GRACE_DAYS`
 * later is the row removed and, if nothing else uses the content, its file unlinked first. The
 * whole step runs under the lock of the content hash, so a concurrent store of the same bytes
 * never loses its file.
 */

import { getMediaPurgeGraceDays } from '@/lib/env';
import { isRegularFile, removeFile } from './files';
import { withShaLock } from './lock';
import { absolutePathFor } from './paths';
import {
  countExpiredLiveAssets,
  countRowsForSha,
  deletePurgeableRows,
  describePurgeableRows,
  listPurgeableShas,
  softDeleteExpiredAssets,
} from './repository';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PurgeOptions {
  /** Clock; defaults to `Date.now()`. */
  now?: number;
  /** Count what would happen and change nothing. */
  dryRun?: boolean;
}

/** The three counters stay apart on purpose: a row can go while its file stays (§5.8.2). */
export interface PurgeReport {
  /** Live rows past `expires_at` that were soft-deleted. */
  softDeleted: number;
  /** Soft-deleted rows older than the grace period that were removed. */
  rowsRemoved: number;
  /** Files unlinked because no row references their content any more. */
  filesRemoved: number;
  bytesFreed: number;
}

interface ShaPurgeResult {
  rowsRemoved: number;
  filesRemoved: number;
  bytesFreed: number;
}

interface FileToUnlink {
  storagePath: string;
  bytes: number;
}

const NOTHING_PURGED: ShaPurgeResult = { rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 };

/** What a purge of one hash would remove: its rows, and its file when nothing else needs it. */
interface ShaPurgePlan {
  rowCount: number;
  fileToUnlink: FileToUnlink | null;
}

/**
 * Decide what a purge of one hash removes: the purgeable rows, and whether the file then
 * loses its last reference. A hash that still has a live row, or a row inside its grace
 * period, keeps its file. Read only: nothing is deleted until the file is dealt with.
 */
function planShaPurge(sha256: string, cutoff: number): ShaPurgePlan {
  const purgeable = describePurgeableRows(sha256, cutoff);
  if (purgeable.rowCount === 0 || purgeable.storagePath === null) {
    return { rowCount: 0, fileToUnlink: null };
  }
  const remainingRows = countRowsForSha(sha256) - purgeable.rowCount;
  const fileToUnlink =
    remainingRows === 0 ? { storagePath: purgeable.storagePath, bytes: purgeable.bytes } : null;
  return { rowCount: purgeable.rowCount, fileToUnlink };
}

/**
 * Purge one hash under its lock: unlink the file first, then delete the rows.
 *
 * The rows are what lets a later pass find the file again, so they go only once the file is
 * gone. A file that cannot be removed (permissions, a handle held open on Windows) leaves its
 * rows in place and is retried by the next pass; the other way round it would be orphaned
 * with no row left to point at it.
 */
async function purgeSha(sha256: string, cutoff: number, dryRun: boolean): Promise<ShaPurgeResult> {
  return withShaLock(sha256, async () => {
    const plan = planShaPurge(sha256, cutoff);
    if (plan.rowCount === 0) return NOTHING_PURGED;
    const { fileToUnlink } = plan;
    let hadFile = false;
    if (fileToUnlink) {
      const filePath = absolutePathFor(fileToUnlink.storagePath);
      try {
        // A file that is already gone (a standby that never had it) frees nothing.
        hadFile = dryRun ? await isRegularFile(filePath) : await removeFile(filePath);
      } catch (error) {
        console.warn(`[media] could not remove ${filePath}; the next purge retries it:`, error);
        return NOTHING_PURGED;
      }
    }
    if (!dryRun) deletePurgeableRows(sha256, cutoff);
    return {
      rowsRemoved: plan.rowCount,
      filesRemoved: hadFile ? 1 : 0,
      bytesFreed: hadFile && fileToUnlink ? fileToUnlink.bytes : 0,
    };
  });
}

/**
 * Run one retention pass.
 *
 * With `dryRun` nothing is written or deleted and the counters say what a real run would
 * do to rows that are already soft-deleted; rows that would only become eligible because
 * this very run soft-deletes them first (grace period 0) are not counted.
 *
 * A file that cannot be removed is logged and its rows are kept for the next run; a failure
 * on one hash never stops the others.
 */
export async function purgeExpiredAssets(options: PurgeOptions = {}): Promise<PurgeReport> {
  const now = options.now ?? Date.now();
  const dryRun = options.dryRun ?? false;
  const cutoff = now - getMediaPurgeGraceDays() * DAY_MS;
  const report: PurgeReport = {
    softDeleted: dryRun ? countExpiredLiveAssets(now) : softDeleteExpiredAssets(now),
    rowsRemoved: 0,
    filesRemoved: 0,
    bytesFreed: 0,
  };
  for (const sha256 of listPurgeableShas(cutoff)) {
    const result = await purgeSha(sha256, cutoff, dryRun);
    report.rowsRemoved += result.rowsRemoved;
    report.filesRemoved += result.filesRemoved;
    report.bytesFreed += result.bytesFreed;
  }
  return report;
}
