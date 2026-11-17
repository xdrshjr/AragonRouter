/**
 * The gateway facade: the only module the routes import (spec §5.1).
 *
 * Routes authenticate, parse and wrap the result; every decision - admission, which upstream,
 * which credential, retries, storage, logging - happens behind these functions.
 */

import { getMediaJobsMode } from '@/lib/env';
import { getLiveAsset } from '../assets/repository';
import { cancelJob, CANCEL_NOTICE } from '../jobs/cancel';
import { getJob } from '../jobs/repository';
import { pollJobIfDue } from '../jobs/worker';
import { MediaAssetNotFoundError } from '../errors';
import { ownsRecord } from '../ownership';
import type { MediaAssetRow, MediaCaller, MediaJobRow } from '../types';

export { generateImages } from './generate-image';
export type { ImageGenerationResult, ImageRequest } from './generate-image';
export { ingestAsset } from './ingest';
export type { IngestRequest } from './ingest';
export { searchCapability, SEARCH_CAPABILITY } from './search';
export type { SearchKind, SearchRequest, SearchResult } from './search';
export { speak } from './speak';
export type { SpeechRequest, SpeechResult } from './speak';
export { submitVideo } from './submit-video';
export type { VideoRequest } from './submit-video';
export { CANCEL_NOTICE, cancelJob };

/** A job and its asset, as one read returns them. */
export interface JobWithAsset {
  job: MediaJobRow;
  asset: MediaAssetRow | null;
}

/**
 * The asset of a finished job, unless it has since been deleted or has outlived its
 * retention (an asset past `expires_at` answers 404 before the purge removes it, so handing
 * out its URL would send the member to a dead link).
 */
export function assetOfJob(job: MediaJobRow): MediaAssetRow | null {
  return job.asset_id ? getLiveAsset(job.asset_id) : null;
}

/**
 * Read a job the caller owns.
 *
 * A due job is nudged along in the background (the passive trigger; the scheduler is the
 * active one), and the current row is returned without waiting for that poll: a request
 * never blocks on an upstream round trip it did not ask for.
 *
 * @throws MediaAssetNotFoundError when the job is missing or not the caller's.
 */
export function readJobFor(caller: MediaCaller, id: string): JobWithAsset {
  const job = getJob(id);
  if (!job || !ownsRecord(caller, job)) throw new MediaAssetNotFoundError();
  // A standby host (`MEDIA_JOBS=off`) must not poll or download: the active host does, and two
  // of them would fetch the same video twice.
  const isDue = job.next_poll_at !== null && job.next_poll_at <= Date.now();
  if (isDue && getMediaJobsMode() === 'on') {
    void pollJobIfDue(id).catch((error: unknown) => {
      console.warn('[media] passive job poll failed:', error);
    });
  }
  return { job, asset: assetOfJob(job) };
}
