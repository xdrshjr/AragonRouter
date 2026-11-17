/**
 * Polling and finishing of one video job (spec §5.7.B).
 *
 * `pollJobIfDue` is the single entry point for both triggers: the scheduler beat and the
 * passive "somebody asked for this job and it is due" path. It claims the job's lease first
 * (so only one of any number of concurrent callers proceeds), then polls the upstream through
 * the shared orchestrator - which sends via the upstream's egress plan and uses the credential
 * that submitted the task - and applies the state table of §5.7.B.
 */

import { isMediaPrivateUpstreamAllowed } from '@/lib/env';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { EgressError } from '@/lib/egress/types';
import { getUserById } from '@/lib/users';
import { redactPreview } from '@/lib/upstream';
import type { PollOutcome } from '../adapters/types';
import { getVideoAdapter } from '../adapters/registry';
import type { DnsLookup } from '../adapters/url-guard';
import { storeAssetFromRemote } from '../assets/store';
import { runAttempts } from '../gateway/attempt';
import { getProvider } from '../providers/repository';
import {
  AssetDownloadError,
  AssetMimeError,
  AssetTooLargeError,
  CapabilityRequestError,
  MediaError,
  RemoteUrlRejectedError,
  StorageQuotaExceededError,
} from '../errors';
import type { CapabilityProviderRow, MediaJobRow } from '../types';
import { LIVE_JOB_STATUSES } from '../types';
import {
  claimJob,
  completeJob,
  extendLease,
  finishJob,
  getJob,
  markDownloading,
  recordDownloadFailure,
  reschedulePoll,
  saveProgress,
} from './repository';

const MIN_LEASE_MS = 120_000;
const LEASE_PADDING_MS = 60_000;
/** A large file takes far longer than one poll; the lease follows it into the download. */
const DOWNLOAD_LEASE_MS = 10 * 60_000;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 30_000;
/** Downloads are retried this many times (over successive polls) before the job fails. */
const MAX_DOWNLOAD_ATTEMPTS = 3;
const MESSAGE_MAX = 300;

export interface PollOptions {
  now?: () => number;
  fetchImpl?: typeof fetch;
  /** DNS lookup override of the artifact download's SSRF guard (tests). */
  lookup?: DnsLookup;
}

/** What one poll round did, for tests and for the scheduler's log line. */
export type PollResult =
  | 'not_due'
  | 'finished_elsewhere'
  | 'progress'
  | 'rescheduled'
  | 'succeeded'
  | 'failed'
  | 'expired'
  | 'cancel_won';

/** Exponential backoff between polls: 2 s, 4 s, ... capped at 30 s. */
export function pollBackoffMs(pollCount: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.min(pollCount, 10), BACKOFF_MAX_MS);
}

function isLive(job: MediaJobRow): boolean {
  return (LIVE_JOB_STATUSES as readonly string[]).includes(job.status);
}

/** Lease long enough for one poll to finish (and the upstream timeout to elapse) plus margin. */
function leaseFor(provider: CapabilityProviderRow | undefined): number {
  return Math.max(provider?.timeout_ms ?? 0, MIN_LEASE_MS) + LEASE_PADDING_MS;
}

/**
 * Claim a due job and poll it once.
 *
 * Returns `not_due` when the lease could not be taken (another caller owns it, or it is not
 * due yet) - never an error: concurrent callers are expected.
 */
export async function pollJobIfDue(id: string, options: PollOptions = {}): Promise<PollResult> {
  const now = (options.now ?? Date.now)();
  const job = getJob(id);
  if (!job || !isLive(job)) return 'finished_elsewhere';
  const provider = getProvider(job.provider_id);
  if (!claimJob(id, now, leaseFor(provider))) return 'not_due';
  const claimed = getJob(id);
  if (!claimed || !isLive(claimed)) return 'finished_elsewhere';
  return pollClaimedJob(claimed, provider, options);
}

async function pollClaimedJob(
  job: MediaJobRow,
  provider: CapabilityProviderRow | undefined,
  options: PollOptions,
): Promise<PollResult> {
  const now = (options.now ?? Date.now)();
  if (now > job.deadline_at) return failJob(job, 'expired', 'local_deadline_exceeded', now);
  if (!provider) {
    // The upstream was deleted; deleting it cancels its live jobs, so this is a late straggler.
    return failJob(job, 'expired', 'upstream_task_expired', now);
  }
  const answer = await pollUpstream(job, provider, options);
  if (answer.state === 'transient') return rescheduleJob(job, now, answer.retryAfterMs);
  if (answer.state === 'missing') return failJob(job, 'expired', 'upstream_task_expired', now);
  if (answer.state === 'garbled') return failJob(job, 'failed', 'invalid_provider_response', now);
  return applyOutcome(job, provider, answer, options);
}

/**
 * What a poll round learned. `transient`: try again later, no sooner than the upstream's own
 * `Retry-After` when it gave one. `missing`: the task is gone. `garbled`: a 2xx we cannot read.
 */
type PollAnswer =
  | PollOutcome
  | { state: 'transient'; retryAfterMs: number | null }
  | { state: 'missing' }
  | { state: 'garbled' };

const TRANSIENT_WITHOUT_HINT: PollAnswer = { state: 'transient', retryAfterMs: null };

async function pollUpstream(
  job: MediaJobRow,
  provider: CapabilityProviderRow,
  options: PollOptions,
): Promise<PollAnswer> {
  const adapter = getVideoAdapter(provider.preset);
  const taskId = job.upstream_task_id ?? '';
  try {
    const won = await runAttempts<PollOutcome>({
      candidates: [provider],
      idempotent: true,
      preferredCredentialId: job.credential_id ?? undefined,
      pollsTask: true,
      now: options.now,
      fetchImpl: options.fetchImpl,
      call: () => ({
        build: (ctx) => {
          if (!adapter.buildPoll) throw new Error('the video adapter cannot poll');
          return adapter.buildPoll(taskId, ctx);
        },
        interpret: (res, ctx) => {
          if (!adapter.interpretPoll) throw new Error('the video adapter cannot interpret a poll');
          return adapter.interpretPoll(res, ctx);
        },
      }),
    });
    return won.output ?? TRANSIENT_WITHOUT_HINT;
  } catch (error) {
    return classifyPollFailure(error);
  }
}

/**
 * A poll that failed is almost never the job's fault: the upstream may be down, throttling or
 * rotating keys, and the task is still alive over there. Only two things end the job - every
 * credential says the task does not exist (404), or a 2xx we cannot read.
 */
function classifyPollFailure(error: unknown): PollAnswer {
  if (error instanceof EgressError) return TRANSIENT_WITHOUT_HINT;
  if (!(error instanceof CapabilityRequestError)) throw error;
  if (error.failure === 'invalid_provider_response') return { state: 'garbled' };
  if (error.upstreamStatus === 404) return { state: 'missing' };
  return { state: 'transient', retryAfterMs: error.retryAfterMs };
}

function rescheduleJob(job: MediaJobRow, now: number, retryAfterMs: number | null): PollResult {
  const delay = Math.max(pollBackoffMs(job.poll_count), retryAfterMs ?? 0);
  reschedulePoll(job.id, now + delay, job.poll_count + 1, now);
  return 'rescheduled';
}

function failJob(
  job: MediaJobRow,
  status: 'failed' | 'expired',
  errorCode: NonNullable<MediaJobRow['error_code']>,
  now: number,
  message: string | null = null,
): PollResult {
  const won = finishJob(job.id, { status, errorCode, errorMessage: message }, now);
  return won ? status : 'cancel_won';
}

async function applyOutcome(
  job: MediaJobRow,
  provider: CapabilityProviderRow,
  outcome: PollOutcome,
  options: PollOptions,
): Promise<PollResult> {
  const now = (options.now ?? Date.now)();
  const nextPollAt = now + pollBackoffMs(job.poll_count);
  switch (outcome.state) {
    case 'queued':
      return saveProgress(
        job.id,
        { status: 'queued', phase: 'queued', nextPollAt, pollCount: job.poll_count + 1 },
        now,
      )
        ? 'progress'
        : 'cancel_won';
    case 'running':
      return saveProgress(
        job.id,
        { status: 'running', phase: 'generating', nextPollAt, pollCount: job.poll_count + 1 },
        now,
      )
        ? 'progress'
        : 'cancel_won';
    case 'failed':
      return failJob(
        job,
        'failed',
        'upstream_generation_failed',
        now,
        redactPreview(outcome.message, [], MESSAGE_MAX, 'the upstream reported a failure'),
      );
    case 'expired':
      return failJob(job, 'expired', 'upstream_task_expired', now);
    case 'succeeded':
      return downloadResult(job, provider, outcome.resultUrl, options);
  }
}

function titleOf(job: MediaJobRow): string | undefined {
  try {
    const params = JSON.parse(job.params_json) as { prompt?: unknown };
    return typeof params.prompt === 'string' ? params.prompt.slice(0, 200) : undefined;
  } catch {
    // params_json is written by this module; an unreadable one only costs the asset its title.
    return undefined;
  }
}

/**
 * Download the finished video and complete the job in one transaction.
 *
 * The completion runs as the store's `finalize` hook, inside the same transaction that inserts
 * the asset row: if a cancellation got there first, `completeJob` matches no row, the store
 * rolls the insert back and removes the orphan file, and the cancellation stands (RV-5).
 */
async function downloadResult(
  job: MediaJobRow,
  provider: CapabilityProviderRow,
  url: string,
  options: PollOptions,
): Promise<PollResult> {
  const now = (options.now ?? Date.now)();
  if (!markDownloading(job.id, now)) return 'cancel_won';
  // The lease must outlive the download's own deadline, or a passive poll re-claims the job
  // and starts a second download of the same file.
  extendLease(job.id, now, Math.max(DOWNLOAD_LEASE_MS, provider.timeout_ms + LEASE_PADDING_MS));
  const owner = job.user_id ? getUserById(job.user_id) : null;
  try {
    const asset = await storeAssetFromRemote({
      url,
      plan: resolveEgressPlan({ kind: 'capability', id: provider.id }, now),
      allowPrivate: isMediaPrivateUpstreamAllowed(),
      source: 'upstream',
      timeoutMs: provider.timeout_ms,
      expectedKind: 'video',
      owner: { userId: job.user_id, apiKeyId: job.api_key_id, isAdmin: owner?.role === 'admin' },
      origin: job.origin === 'admin_test' ? 'admin_test' : 'generated',
      capabilityId: job.capability_id,
      providerId: provider.id,
      jobId: job.id,
      title: titleOf(job),
      now,
      fetchImpl: options.fetchImpl,
      lookup: options.lookup,
      finalize: (stored) => completeJob(job.id, stored.id, now),
    });
    return asset === null ? 'cancel_won' : 'succeeded';
  } catch (error) {
    return handleDownloadFailure(job, error, now);
  }
}

/** Retry a failed download over the next polls; after the third failure the job fails. */
function handleDownloadFailure(job: MediaJobRow, error: unknown, now: number): PollResult {
  // The member reads this message: only a typed media error (written to be shown) is quoted;
  // anything else (a filesystem error names server paths) gets the generic sentence.
  const message = redactPreview(
    error instanceof MediaError ? error.message : '',
    [],
    MESSAGE_MAX,
    'the video could not be downloaded',
  );
  console.warn('[media] job download failed:', job.id, describeDownloadFailure(error));
  if (isHopelessDownload(error)) {
    return failJob(job, 'failed', 'asset_download_failed', now, message);
  }
  const failures = recordDownloadFailure(job.id, now + pollBackoffMs(job.poll_count), now);
  if (failures < MAX_DOWNLOAD_ATTEMPTS) return 'rescheduled';
  return failJob(job, 'failed', 'asset_download_failed', now, message);
}

/** The operator's reason for a failed download (the typed error keeps it apart from its message). */
function describeDownloadFailure(error: unknown): string {
  if (error instanceof AssetDownloadError) return error.detail;
  return error instanceof Error ? error.message : String(error);
}

/**
 * A download another poll cannot fix: the file is not a video, is too big, or the account has
 * no room, and the upstream's URL was refused. Retrying would only fetch up to the size limit
 * again, twice more, to reach the same answer.
 */
function isHopelessDownload(error: unknown): boolean {
  return (
    error instanceof AssetMimeError ||
    error instanceof AssetTooLargeError ||
    error instanceof StorageQuotaExceededError ||
    error instanceof RemoteUrlRejectedError
  );
}
