/**
 * Synchronous generation: AI images (spec §5.7.A).
 *
 * `count` (1-4) independent single-image calls, at most two at a time. The upstream's `n`
 * parameter is deliberately not used (RV-9): its support and billing are unverified, and one
 * failure would take the whole batch with it. Independent calls allow partial success, which
 * is a `200` with `failed > 0`.
 *
 * The upstream's image URL is short-lived, so each image is downloaded and stored inside the
 * same request, through the upstream's own egress plan.
 */

import { isMediaPrivateUpstreamAllowed } from '@/lib/env';
import { resolveEgressPlan } from '@/lib/egress/binding';
import type { ImageGenerationInput, ImageGenerationOutput } from '../adapters/types';
import { getImageAdapter } from '../adapters/registry';
import { assertCallerHasStorageRoom } from '../assets/storage-quota';
import { storeAssetFromRemote } from '../assets/store';
import { MediaError } from '../errors';
import {
  failureClientFields,
  failureDetailField,
  failureLogFields,
  logMediaRequest,
} from '../logging';
import type { MediaAssetRow, MediaCaller } from '../types';
import { admit, countRefundable, isRefundableFailure } from './admission';
import { runAttempts, type AttemptSuccess } from './attempt';
import { planCandidates, type CandidatePlan } from './candidates';
import { readIntegerInRange, runBatch } from './fields';
import { resolveReference } from './references';

const IMAGE_CONCURRENCY = 2;
const MAX_IMAGES = 4;
const ERROR_MESSAGE_MAX = 200;

export interface ImageRequest {
  caller: MediaCaller;
  body: Record<string, unknown>;
  /** Real request path, for the log row. */
  path: string;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface ImageGenerationResult {
  assets: MediaAssetRow[];
  failed: number;
  /** One entry per failed image: a stable code and a client-safe message. */
  errors: Array<{ code: string; message: string }>;
  model: string;
  latencyMs: number;
}

interface OneImage {
  asset: MediaAssetRow;
  won: AttemptSuccess<ImageGenerationOutput>;
  model: string;
}

/** What each single image needs besides the shared plan. */
interface ImageJob {
  plan: CandidatePlan<ImageGenerationInput, ImageGenerationOutput>;
  request: ImageRequest;
  /** Live test: pin one credential and tag the asset as an admin test. */
  pinnedCredentialId?: string;
  origin: 'generated' | 'admin_test';
}

/**
 * Generate and store one image: the shared building block of the API path and the live test.
 *
 * @throws CapabilityRequestError / EgressError / MediaError exactly as `runAttempts` and the
 *   asset store raise them.
 */
export async function generateOneImage(job: ImageJob): Promise<OneImage> {
  const { plan, request } = job;
  const won = await runAttempts<ImageGenerationOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    signal: request.signal,
    pinnedCredentialId: job.pinnedCredentialId,
    now: request.now,
    fetchImpl: request.fetchImpl,
  });
  const input = plan.inputFor(won.provider);
  const url = won.output?.url;
  if (!url) throw new MediaError('invalid_provider_response', 'the upstream returned no image');
  const now = (request.now ?? Date.now)();
  const asset = await storeAssetFromRemote({
    url,
    plan: resolveEgressPlan({ kind: 'capability', id: won.provider.id }, now),
    allowPrivate: isMediaPrivateUpstreamAllowed(),
    source: 'upstream',
    timeoutMs: won.provider.timeout_ms,
    signal: request.signal,
    expectedKind: 'image',
    owner: {
      userId: request.caller.userId,
      apiKeyId: request.caller.apiKeyId,
      isAdmin: request.caller.isAdmin,
    },
    origin: job.origin,
    capabilityId: 'ai_image',
    providerId: won.provider.id,
    title: input.prompt.slice(0, 200),
    now,
    fetchImpl: request.fetchImpl,
  });
  if (!asset) throw new MediaError('upstream_unavailable', 'the image could not be stored');
  return { asset, won, model: input.model };
}

function describeFailure(reason: unknown): { code: string; message: string } {
  const { code, message } = failureClientFields(reason);
  return { code, message: message.slice(0, ERROR_MESSAGE_MAX) };
}

interface BatchTotals {
  providerAttempts: number;
  credentialAttempts: number;
  nodeAttempts: number;
}

function totalsOf(images: OneImage[]): BatchTotals {
  return images.reduce<BatchTotals>(
    (sum, { won }) => ({
      providerAttempts: sum.providerAttempts + won.providerAttempts,
      credentialAttempts: sum.credentialAttempts + won.credentialAttempts,
      nodeAttempts: sum.nodeAttempts + won.nodeAttempts,
    }),
    { providerAttempts: 0, credentialAttempts: 0, nodeAttempts: 0 },
  );
}

interface BatchOutcome {
  images: OneImage[];
  startedAt: number;
  /** Units the batch used up once its refunds were made. */
  units: number;
  failure?: unknown;
}

function logImageBatch(request: ImageRequest, outcome: BatchOutcome): void {
  const { images, startedAt, units, failure } = outcome;
  const first = images[0];
  const totals = totalsOf(images);
  const failed = failure === undefined ? undefined : failureLogFields(failure);
  logMediaRequest({
    path: request.path,
    capability: 'ai_image',
    caller: request.caller,
    status: failed ? failed.status : 200,
    error: failed ? failed.error : null,
    // The transport sentence behind the failure that dead-ends `submission_unknown` on video.
    errorDetail: failureDetailField(failure),
    latencyMs: (request.now ?? Date.now)() - startedAt,
    model: first?.model ?? null,
    upstream: first?.won.provider.name ?? null,
    providerId: first?.won.provider.id ?? null,
    credentialId: first?.won.credentialId ?? null,
    assetId: first?.asset.id ?? null,
    attempts: totals.providerAttempts || null,
    credentialAttempts: totals.credentialAttempts || null,
    egress: first?.won.egress
      ? { ...first.won.egress, attempts: totals.nodeAttempts || null }
      : null,
    units,
  });
}

/** The request body with a site-asset `referenceImage` inlined as the upstream needs it. */
async function withResolvedReference(
  caller: ImageRequest['caller'],
  body: ImageRequest['body'],
): Promise<Record<string, unknown>> {
  const raw: Record<string, unknown> = { ...body };
  if (body.referenceImage === undefined || body.referenceImage === null) return raw;
  const reference = await resolveReference(caller, 'referenceImage', body.referenceImage);
  raw.referenceImage = reference.wire;
  return raw;
}

/**
 * Generate 1-4 images for a caller.
 *
 * @throws MediaError for a refusal (quota, tier, concurrency, not configured),
 *   MediaValidationError / AdapterContractError for a bad field, and the failure of the first
 *   image when none succeeded. A partial success is returned, not thrown.
 */
export async function generateImages(request: ImageRequest): Promise<ImageGenerationResult> {
  const { caller, body } = request;
  const count = readIntegerInRange(body.count, 'count', { min: 1, max: MAX_IMAGES, fallback: 1 });
  const admission = admit(caller, 'ai_image', count);
  const startedAt = (request.now ?? Date.now)();
  let isLogged = false;
  let isBatchSettled = false;
  try {
    assertCallerHasStorageRoom(caller, startedAt);
    // After admission: reading the reference file is work a refused caller must not cause.
    const raw = await withResolvedReference(caller, body);
    const plan = planCandidates({
      capabilityId: 'ai_image',
      raw,
      now: startedAt,
      adapterFor: getImageAdapter,
    });
    const settled = await runBatch(count, IMAGE_CONCURRENCY, () =>
      generateOneImage({ plan, request, origin: 'generated' }),
    );
    isBatchSettled = true;
    const images = settled.flatMap((entry) => (entry.status === 'fulfilled' ? [entry.value] : []));
    const failures = settled.flatMap((entry) =>
      entry.status === 'rejected' ? [entry.reason] : [],
    );
    // Only a failure that provably started no generation gives its unit back.
    admission.refund(countRefundable(failures, request.signal));
    const firstImage = images[0];
    isLogged = true;
    const units = admission.consumedUnits();
    if (!firstImage) {
      logImageBatch(request, { images, startedAt, units, failure: failures[0] });
      throw failures[0];
    }
    logImageBatch(request, { images, startedAt, units });
    return {
      assets: images.map((image) => image.asset),
      failed: failures.length,
      errors: failures.map(describeFailure),
      model: firstImage.model,
      latencyMs: (request.now ?? Date.now)() - startedAt,
    };
  } catch (error) {
    // Refused before any upstream call: every reserved unit goes back. A batch that ran has
    // already refunded what it may.
    if (!isBatchSettled && isRefundableFailure(error, request.signal)) admission.refund();
    if (!isLogged) {
      const units = admission.consumedUnits();
      logImageBatch(request, { images: [], startedAt, units, failure: error });
    }
    throw error;
  } finally {
    admission.release();
  }
}
