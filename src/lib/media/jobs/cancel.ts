/**
 * Local cancellation of a video job (spec §5.7.B).
 *
 * "Local" is the honest word: the upstream offers no cancel call, so the task keeps running
 * there and is still billed. Cancelling only stops this gateway from waiting for it and from
 * downloading its result. The response says so (`upstreamStillRunning`), and so does every
 * confirmation dialog.
 */

import { JobAlreadyFinishedError, MediaAssetNotFoundError } from '../errors';
import { ownsRecord } from '../ownership';
import type { MediaCaller, MediaJobRow } from '../types';
import { LIVE_JOB_STATUSES } from '../types';
import { finishJob, getJob } from './repository';

/** Spelled out in the API reply so a client cannot mistake "cancelled" for "stopped upstream". */
export const CANCEL_NOTICE =
  'The job was cancelled here, but the upstream task cannot be cancelled: it keeps running ' +
  'and is still billed by the provider.';

function isLive(job: MediaJobRow): boolean {
  return (LIVE_JOB_STATUSES as readonly string[]).includes(job.status);
}

/**
 * Cancel a live job the caller owns (an admin may cancel anyone's).
 *
 * The write is a conditional `UPDATE`, so a completion that lands first wins and this call
 * reports "already finished" instead of overwriting it.
 *
 * @throws MediaAssetNotFoundError when the job does not exist or is not the caller's (one
 *   404 for both: the endpoint must not reveal whether somebody else's id exists).
 * @throws JobAlreadyFinishedError when the job already reached a terminal state.
 */
export function cancelJob(caller: MediaCaller, id: string, now: number = Date.now()): MediaJobRow {
  const job = getJob(id);
  if (!job || !ownsRecord(caller, job)) throw new MediaAssetNotFoundError();
  if (!isLive(job)) throw new JobAlreadyFinishedError();
  const won = finishJob(id, { status: 'cancelled', errorCode: null, errorMessage: null }, now);
  if (!won) throw new JobAlreadyFinishedError();
  const after = getJob(id);
  if (!after) throw new MediaAssetNotFoundError();
  return after;
}
