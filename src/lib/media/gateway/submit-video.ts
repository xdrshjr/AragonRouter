/**
 * The submit half of asynchronous generation: AI video (spec §5.7.B).
 *
 * Submitting means one paid create call to the upstream, then one `media_jobs` row; polling
 * and download belong to `jobs/worker.ts`. Three details are easy to get wrong:
 *
 *  - the "being submitted" mark taken by admission stays held until the row exists, because
 *    the database cannot see a submission that is still in flight (RV-6);
 *  - a create call whose outcome is unknown ends as an already-failed job with
 *    `submission_unknown` - it is never retried on another key (the upstream may have started
 *    and be billing a task we have no id for) and its quota is not refunded;
 *  - frames are recorded as `{type:'asset'|'url'|'inline'}`, never as base64 (params <= 8 KiB).
 */

import { getMediaVideoTimeoutMs } from '@/lib/env';
import type { VideoGenerationInput, VideoSubmission } from '../adapters/types';
import { getVideoAdapter } from '../adapters/registry';
import { CapabilityRequestError } from '../errors';
import { insertFailedJob, insertJob, getJob } from '../jobs/repository';
import { failureDetailField, failureLogFields, logMediaRequest } from '../logging';
import type { MediaCaller, MediaJobRow } from '../types';
import { assertCallerHasStorageRoom } from '../assets/storage-quota';
import { admit, isRefundableFailure, type Admission } from './admission';
import { runAttempts, type AttemptSuccess } from './attempt';
import { planCandidates } from './candidates';
import {
  resolveReference,
  resolveReferenceList,
  type ResolvedReference,
  type StoredReference,
} from './references';

const PARAMS_MAX_BYTES = 8 * 1024;

export interface VideoRequest {
  caller: MediaCaller;
  body: Record<string, unknown>;
  path: string;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

interface ResolvedFrames {
  raw: Record<string, unknown>;
  stored: {
    firstFrame?: StoredReference;
    lastFrame?: StoredReference;
    references?: StoredReference[];
  };
}

/** Every picture of a video request is a frame: a site asset must be a size the upstream takes. */
const FRAME_RULES = { checksFrameSize: true } as const;

/** Rewrite every picture field to what the adapter should receive and remember how to store it. */
async function resolveFrames(request: VideoRequest): Promise<ResolvedFrames> {
  const { caller, body } = request;
  const raw: Record<string, unknown> = { ...body };
  const stored: ResolvedFrames['stored'] = {};
  const single = async (
    field: 'firstFrameUrl' | 'lastFrameUrl',
  ): Promise<ResolvedReference | null> => {
    const value = body[field];
    if (value === undefined || value === null) return null;
    const resolved = await resolveReference(caller, field, value, FRAME_RULES);
    raw[field] = resolved.wire;
    return resolved;
  };
  const first = await single('firstFrameUrl');
  const last = await single('lastFrameUrl');
  const references = await resolveReferenceList(
    caller,
    'referenceImageUrls',
    body.referenceImageUrls,
    FRAME_RULES,
  );
  if (references.length > 0) raw.referenceImageUrls = references.map((entry) => entry.wire);
  if (first) stored.firstFrame = first.stored;
  if (last) stored.lastFrame = last.stored;
  if (references.length > 0) stored.references = references.map((entry) => entry.stored);
  return { raw, stored };
}

/** The normalised parameters a job keeps: prompt included, pictures as references only. */
function paramsJsonOf(input: VideoGenerationInput, stored: ResolvedFrames['stored']): string {
  const text = JSON.stringify({
    prompt: input.prompt,
    duration: input.duration,
    resolution: input.resolution,
    aspectRatio: input.aspectRatio,
    mode: input.mode,
    watermark: input.watermark,
    cameraFixed: input.cameraFixed,
    ...stored,
  });
  // Frame URLs are the only unbounded part; a request that cannot fit is cut to the prompt.
  if (Buffer.byteLength(text) <= PARAMS_MAX_BYTES) return text;
  return JSON.stringify({
    prompt: input.prompt,
    duration: input.duration,
    resolution: input.resolution,
    aspectRatio: input.aspectRatio,
    mode: input.mode,
  });
}

interface LogContext {
  request: VideoRequest;
  startedAt: number;
  /** Units the submission used up once its refund, if any, was made. */
  units: number;
  won?: AttemptSuccess<VideoSubmission>;
  jobId?: string;
  model?: string;
  failure?: unknown;
  /** A 202 that still carries a reason (the unknown submission), logged in `error`. */
  note?: string;
  /** Overrides the derived detail where `failure` is not the error being reported. */
  detail?: string | null;
}

function logSubmission(context: LogContext): void {
  const { request, won, failure } = context;
  const failed = failure === undefined ? undefined : failureLogFields(failure);
  logMediaRequest({
    path: request.path,
    capability: 'ai_video',
    caller: request.caller,
    status: failed ? failed.status : 202,
    error: failed ? failed.error : (context.note ?? null),
    errorDetail: context.detail ?? failureDetailField(failure),
    latencyMs: (request.now ?? Date.now)() - context.startedAt,
    model: context.model ?? null,
    upstream: won?.provider.name ?? null,
    providerId: won?.provider.id ?? null,
    credentialId: won?.credentialId ?? null,
    jobId: context.jobId ?? null,
    attempts: won?.providerAttempts ?? null,
    credentialAttempts: won?.credentialAttempts ?? null,
    egress: won?.egress ? { ...won.egress, attempts: won.nodeAttempts } : null,
    units: context.units,
  });
}

/**
 * Submit a video generation and return the new job.
 *
 * @returns the queued job; or, when the create call's outcome is unknown, a job that is
 *   already `failed` with `submission_unknown` (still a 202: the request was accepted).
 * @throws MediaError for a refusal, MediaValidationError / AdapterContractError for a bad
 *   field, CapabilityRequestError for any other upstream failure (the quota is refunded).
 */
export async function submitVideo(request: VideoRequest): Promise<MediaJobRow> {
  const { caller } = request;
  // Admission first: resolving a frame reads and base64-encodes a file, work a caller who is
  // refused (tier, quota, concurrency) must not be able to make the process do.
  const admission = admit(caller, 'ai_video', 1);
  const startedAt = (request.now ?? Date.now)();
  try {
    assertCallerHasStorageRoom(caller, startedAt);
    const { raw, stored } = await resolveFrames(request);
    const plan = planCandidates({
      capabilityId: 'ai_video',
      raw,
      now: startedAt,
      adapterFor: getVideoAdapter,
    });
    try {
      const won = await runAttempts<VideoSubmission>({
        candidates: plan.providers,
        call: plan.call,
        idempotent: false,
        signal: request.signal,
        now: request.now,
        fetchImpl: request.fetchImpl,
      });
      return recordJob({ request, plan, won, stored, startedAt, admission });
    } catch (error) {
      if (error instanceof CapabilityRequestError && error.failure === 'submission_unknown') {
        return recordUnknownSubmission({ request, plan, stored, startedAt, admission, error });
      }
      throw error;
    }
  } catch (error) {
    if (isRefundableFailure(error, request.signal)) admission.refund();
    logSubmission({ request, startedAt, units: admission.consumedUnits(), failure: error });
    throw error;
  } finally {
    admission.release();
  }
}

interface RecordInput {
  request: VideoRequest;
  plan: ReturnType<typeof planCandidates<VideoGenerationInput, VideoSubmission>>;
  stored: ResolvedFrames['stored'];
  startedAt: number;
  admission: Admission;
}

function recordJob(input: RecordInput & { won: AttemptSuccess<VideoSubmission> }): MediaJobRow {
  const { request, plan, won, stored, startedAt, admission } = input;
  const spec = plan.inputFor(won.provider);
  const taskId = won.output?.taskId;
  if (!taskId) throw new CapabilityRequestError('invalid_provider_response', 'no task id returned');
  const now = (request.now ?? Date.now)();
  const id = insertJob({
    capabilityId: 'ai_video',
    providerId: won.provider.id,
    credentialId: won.credentialId,
    userId: request.caller.userId,
    apiKeyId: request.caller.apiKeyId,
    upstreamTaskId: taskId,
    model: spec.model,
    paramsJson: paramsJsonOf(spec, stored),
    deadlineAt: now + getMediaVideoTimeoutMs(),
    now,
  });
  const units = admission.consumedUnits();
  logSubmission({ request, startedAt, units, won, jobId: id, model: spec.model });
  const job = getJob(id);
  if (!job) throw new Error(`job ${id} vanished right after it was written`);
  return job;
}

function recordUnknownSubmission(
  input: RecordInput & { error: CapabilityRequestError },
): MediaJobRow {
  const { request, plan, stored, startedAt, admission, error } = input;
  // The job names the upstream and key that actually received the create call: that is where
  // the operator has to look for a task nobody has an id for.
  const provider = plan.providers.find((candidate) => candidate.id === error.providerId);
  if (!provider) throw error;
  const spec = plan.inputFor(provider);
  const now = (request.now ?? Date.now)();
  const id = insertFailedJob({
    capabilityId: 'ai_video',
    providerId: provider.id,
    credentialId: error.credentialId,
    userId: request.caller.userId,
    apiKeyId: request.caller.apiKeyId,
    model: spec.model,
    paramsJson: paramsJsonOf(spec, stored),
    deadlineAt: now + getMediaVideoTimeoutMs(),
    errorCode: 'submission_unknown',
    errorMessage: 'the submission may or may not have reached the upstream',
    now,
  });
  logSubmission({
    request,
    startedAt,
    units: admission.consumedUnits(),
    jobId: id,
    model: spec.model,
    note: 'submission_unknown',
    // The job row keeps its fixed message (the UI maps it to a translated sentence); the
    // transport evidence goes to the log row, tied to the same `job_id`.
    detail: failureDetailField(error),
  });
  const job = getJob(id);
  if (!job) throw new Error(`job ${id} vanished right after it was written`);
  return job;
}
