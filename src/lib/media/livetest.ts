/**
 * The live test (spec §5.10, layer 3): run one fixed minimal sample through a real upstream
 * and a real credential, end to end, so an administrator can prove a setup before enabling it.
 *
 * It is the only proof that an ARK model is actually activated (the probe only proves the key
 * is accepted). Because the natural rollout is "create the upstream disabled, paste the key,
 * test, then enable", a live test deliberately bypasses every access gate: the capability, the
 * upstream and the credential may all still be disabled (RV-14). It still requires an admin
 * (the route's job), an explicit confirmation for billed samples, the per-credential throttle,
 * the upstream's own egress plan, and it writes one log row. It takes no concurrency slot and
 * reserves no quota; its products are tagged `admin_test` and expire after 24 hours.
 */

import { getMediaProbeThrottleMs, getMediaVideoTimeoutMs } from '@/lib/env';
import { EgressError } from '@/lib/egress/types';
import { findVideoModelSpec, resolveDefaultVideoModelId } from './adapters/ark-video-specs';
import {
  getAudioSearchAdapter,
  getImageAdapter,
  getImageSearchAdapter,
  getSpeechAdapter,
  getVideoAdapter,
  getVideoSearchAdapter,
} from './adapters/registry';
import type {
  SearchPage,
  SpeechOutput,
  VideoGenerationInput,
  VideoResolution,
  VideoSubmission,
} from './adapters/types';
import { storeAssetFromBytes } from './assets/store';
import { appendCapabilityEvent } from './credentials/events';
import { getCredential } from './credentials/repository';
import { selectCapabilityCredentialOrder } from './credentials/selection';
import {
  CapabilityNotFoundError,
  CapabilityRequestError,
  ConfirmRequiredError,
  MediaError,
  NoCredentialError,
  ProbeThrottledError,
} from './errors';
import { runAttempts } from './gateway/attempt';
import { planCandidates } from './gateway/candidates';
import { generateOneImage } from './gateway/generate-image';
import { insertJob } from './jobs/repository';
import { failureDetailField, failureLogFields, logMediaRequest } from './logging';
import { getProvider, parseProviderParams, setProviderLastLive } from './providers/repository';
import type { CapabilityId, CapabilityProviderRow, MediaCaller, ProbeOutcome } from './types';
import type { LiveTestResultDto } from './view-types';

/** Capabilities whose sample costs real money. */
export const BILLED_CAPABILITIES: ReadonlySet<CapabilityId> = new Set([
  'ai_image',
  'ai_video',
  'tts',
]);

const SAMPLE_SEARCH_PAGE_SIZE = 3;
/** A failed live test is logged as a bad-gateway row: the sample did not get what it needed. */
const LIVE_TEST_FAILURE_STATUS = 502;
const SAMPLE_IMAGE_PROMPT = 'a red apple on a white table';
const SAMPLE_VIDEO_PROMPT = 'a calm lake at sunrise';
const SAMPLE_VIDEO_RESOLUTION: VideoResolution = '480p';
const SAMPLE_SPEECH_TEXT = '你好，这是一次测试。';
const SAMPLE_SEARCH_QUERY: Readonly<Record<string, string>> = {
  image_search: 'nature',
  video_search: 'nature',
  audio_search: 'rain',
};

export interface LiveTestOptions {
  providerId: string;
  credentialId?: string;
  confirmBilled?: boolean;
  /** The administrator who asked; the log row and the products belong to them. */
  adminUserId: string;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

interface SampleContext {
  provider: CapabilityProviderRow;
  credentialId: string;
  caller: MediaCaller;
  now: () => number;
  fetchImpl?: typeof fetch;
}

interface SampleOutcome {
  preview: NonNullable<LiveTestResultDto['preview']>;
  egressNodeName: string | null;
}

type SampleRunner = (context: SampleContext) => Promise<SampleOutcome>;

/** Last time each credential was tested: one throttle for every kind of test. */
const lastTestAt = new Map<string, number>();

function adminCaller(userId: string): MediaCaller {
  return {
    via: 'session',
    userId,
    apiKeyId: null,
    tier: null,
    isAdmin: true,
    isUnscoped: true,
    key: `user:${userId}`,
  };
}

function enforceThrottle(credentialId: string, now: number): void {
  const wait = (lastTestAt.get(credentialId) ?? 0) + getMediaProbeThrottleMs() - now;
  if (wait > 0) throw new ProbeThrottledError(Math.ceil(wait / 1000));
  lastTestAt.set(credentialId, now);
}

/** The credential to test with: the one asked for, otherwise the best serviceable one. */
function chooseCredentialId(
  provider: CapabilityProviderRow,
  requested: string | undefined,
  now: number,
): string {
  if (requested) {
    const row = getCredential(requested);
    if (!row || row.provider_id !== provider.id) throw new CapabilityNotFoundError();
    return requested;
  }
  const first = selectCapabilityCredentialOrder(provider.id, now)[0];
  if (!first) throw new NoCredentialError();
  return first.id;
}

function testPath(provider: CapabilityProviderRow): string {
  return `/api/admin/capability-providers/${provider.id}/test`;
}

/* ------------------------------------------------------------------ samples */

const runImageSample: SampleRunner = async (context) => {
  const { provider, credentialId, caller } = context;
  const plan = planCandidates({
    capabilityId: 'ai_image',
    raw: { prompt: SAMPLE_IMAGE_PROMPT, size: '1024x1024', watermark: false },
    now: context.now(),
    adapterFor: getImageAdapter,
    onlyProvider: provider,
  });
  const image = await generateOneImage({
    plan,
    pinnedCredentialId: credentialId,
    origin: 'admin_test',
    request: {
      caller,
      body: {},
      path: testPath(provider),
      now: context.now,
      fetchImpl: context.fetchImpl,
    },
  });
  return {
    preview: { assetId: image.asset.id },
    egressNodeName: image.won.egress?.nodeName ?? null,
  };
};

function sampleParamsJson(input: VideoGenerationInput): string {
  return JSON.stringify({
    prompt: input.prompt,
    duration: input.duration,
    resolution: input.resolution,
    aspectRatio: input.aspectRatio,
    mode: input.mode,
  });
}

/**
 * The cheapest resolution the upstream's default model offers. The sample is meant to be the
 * smallest request that can pass, and a custom model only offers 720p: asking it for 480p
 * would make its live test impossible to pass.
 */
function sampleResolutionFor(provider: CapabilityProviderRow): VideoResolution {
  const params = parseProviderParams(provider);
  const spec = findVideoModelSpec(params, resolveDefaultVideoModelId(params));
  return spec?.resolutions[0] ?? SAMPLE_VIDEO_RESOLUTION;
}

const runVideoSample: SampleRunner = async (context) => {
  const { provider, credentialId, caller } = context;
  const now = context.now();
  const plan = planCandidates({
    capabilityId: 'ai_video',
    raw: {
      prompt: SAMPLE_VIDEO_PROMPT,
      duration: 4,
      resolution: sampleResolutionFor(provider),
      aspectRatio: '16:9',
    },
    now,
    adapterFor: getVideoAdapter,
    onlyProvider: provider,
  });
  const won = await runAttempts<VideoSubmission>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    pinnedCredentialId: credentialId,
    now: context.now,
    fetchImpl: context.fetchImpl,
  });
  const input = plan.inputFor(won.provider);
  const jobId = insertJob({
    capabilityId: 'ai_video',
    providerId: won.provider.id,
    credentialId,
    userId: caller.userId,
    apiKeyId: null,
    upstreamTaskId: won.output?.taskId ?? '',
    model: input.model,
    paramsJson: sampleParamsJson(input),
    deadlineAt: now + getMediaVideoTimeoutMs(),
    origin: 'admin_test',
    now,
  });
  return { preview: { jobId }, egressNodeName: won.egress?.nodeName ?? null };
};

const runSpeechSample: SampleRunner = async (context) => {
  const { provider, credentialId, caller } = context;
  const plan = planCandidates({
    capabilityId: 'tts',
    raw: { text: SAMPLE_SPEECH_TEXT },
    now: context.now(),
    adapterFor: getSpeechAdapter,
    onlyProvider: provider,
  });
  const won = await runAttempts<SpeechOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    pinnedCredentialId: credentialId,
    now: context.now,
    fetchImpl: context.fetchImpl,
  });
  const audio = won.output?.audio;
  if (!audio) throw new CapabilityRequestError('invalid_provider_response', 'no audio returned');
  const asset = await storeAssetFromBytes(audio, {
    owner: { userId: caller.userId, apiKeyId: null, isAdmin: true },
    origin: 'admin_test',
    capabilityId: 'tts',
    providerId: won.provider.id,
    title: SAMPLE_SPEECH_TEXT,
    declaredMime: 'audio/mpeg',
    expectedKind: 'audio',
    now: context.now(),
  });
  if (!asset) throw new CapabilityRequestError('invalid_provider_response', 'audio not stored');
  return { preview: { assetId: asset.id }, egressNodeName: won.egress?.nodeName ?? null };
};

/** A search sample: free, so it needs no confirmation; the first three results come back. */
function searchSampleRunner(
  capabilityId: 'image_search' | 'video_search' | 'audio_search',
  adapterFor:
    | typeof getImageSearchAdapter
    | typeof getVideoSearchAdapter
    | typeof getAudioSearchAdapter,
): SampleRunner {
  return async (context) => {
    const plan = planCandidates({
      capabilityId,
      raw: { query: SAMPLE_SEARCH_QUERY[capabilityId], page: 1, perPage: SAMPLE_SEARCH_PAGE_SIZE },
      now: context.now(),
      adapterFor: adapterFor as typeof getImageSearchAdapter,
      onlyProvider: context.provider,
    });
    const won = await runAttempts<SearchPage<object>>({
      candidates: plan.providers,
      call: plan.call as never,
      idempotent: true,
      pinnedCredentialId: context.credentialId,
      now: context.now,
      fetchImpl: context.fetchImpl,
    });
    const items = (won.output?.items ?? []).slice(0, SAMPLE_SEARCH_PAGE_SIZE);
    return {
      preview: { items: items as Array<Record<string, unknown>> },
      egressNodeName: won.egress?.nodeName ?? null,
    };
  };
}

const SAMPLE_RUNNERS: Readonly<Record<CapabilityId, SampleRunner>> = {
  ai_image: runImageSample,
  ai_video: runVideoSample,
  tts: runSpeechSample,
  image_search: searchSampleRunner('image_search', getImageSearchAdapter),
  video_search: searchSampleRunner('video_search', getVideoSearchAdapter),
  audio_search: searchSampleRunner('audio_search', getAudioSearchAdapter),
};

/* ------------------------------------------------------------------ outcome */

const FAILURE_OUTCOMES: Readonly<Record<string, ProbeOutcome>> = {
  invalid_credentials: 'invalid_credentials',
  not_entitled: 'not_entitled',
  quota_exhausted: 'not_entitled',
  rate_limited: 'rate_limited',
  unreachable: 'unreachable',
  timeout: 'unreachable',
  submission_unknown: 'unreachable',
  upstream_error: 'upstream_error',
};

/** The probe outcome a failed sample maps to; `null` when none of the seven fits. */
function outcomeOf(error: unknown, failure: string | null): ProbeOutcome | null {
  if (error instanceof EgressError) return 'unreachable';
  return (failure && FAILURE_OUTCOMES[failure]) || null;
}

function failedResult(
  error: unknown,
  base: Pick<LiveTestResultDto, 'latencyMs' | 'credentialLabel'>,
): LiveTestResultDto {
  const fields = failureLogFields(error);
  const failure = error instanceof CapabilityRequestError ? error.failure : null;
  const message = error instanceof Error ? error.message : 'the live test failed';
  return {
    ...base,
    ok: false,
    outcome: outcomeOf(error, failure),
    failure: failure ?? fields.error,
    egress: null,
    preview: null,
    error: { code: fields.error, message: message.slice(0, 300) },
  };
}

/**
 * Run the fixed sample of an upstream's capability through one credential.
 *
 * @throws CapabilityNotFoundError for an unknown upstream or a credential of another one,
 *   ConfirmRequiredError for a billed sample without confirmation, NoCredentialError,
 *   ProbeThrottledError. A failure of the sample itself is a result (`ok: false`), not a throw.
 */
export async function runLiveTest(options: LiveTestOptions): Promise<LiveTestResultDto> {
  const now = options.now ?? Date.now;
  const provider = getProvider(options.providerId);
  if (!provider) throw new CapabilityNotFoundError();
  const capabilityId = provider.capability_id;
  if (BILLED_CAPABILITIES.has(capabilityId) && options.confirmBilled !== true) {
    throw new ConfirmRequiredError();
  }
  const credentialId = chooseCredentialId(provider, options.credentialId, now());
  enforceThrottle(credentialId, now());
  const caller = adminCaller(options.adminUserId);
  const credentialLabel = getCredential(credentialId)?.label ?? credentialId;
  const startedAt = now();
  let result: LiveTestResultDto;
  // Kept beside the DTO: a transport sentence has no place in the response contract, but the log
  // row of a failed probe is exactly where an operator looks for it next.
  let failure: unknown;
  try {
    const sample = await SAMPLE_RUNNERS[capabilityId]({
      provider,
      credentialId,
      caller,
      now,
      fetchImpl: options.fetchImpl,
    });
    result = {
      ok: true,
      outcome: 'ok',
      failure: null,
      latencyMs: now() - startedAt,
      credentialLabel,
      egress: sample.egressNodeName ? { nodeName: sample.egressNodeName } : null,
      preview: sample.preview,
      error: null,
    };
  } catch (error) {
    if (error instanceof MediaError && error.code === 'invalid_request') throw error;
    failure = error;
    result = failedResult(error, { latencyMs: now() - startedAt, credentialLabel });
  }
  recordLiveTest({ provider, caller, credentialId, result, failure, now: now() });
  return result;
}

interface LiveRecord {
  provider: CapabilityProviderRow;
  caller: MediaCaller;
  credentialId: string;
  result: LiveTestResultDto;
  /** The thrown failure behind `result`, when the sample failed instead of answering. */
  failure?: unknown;
  now: number;
}

/** Persist the badge, the one log row and the timeline event of a finished live test. */
function recordLiveTest(record: LiveRecord): void {
  const { provider, caller, credentialId, result, now } = record;
  setProviderLastLive({ providerId: provider.id, ok: result.ok, now });
  logMediaRequest({
    path: testPath(provider),
    capability: provider.capability_id,
    caller: { userId: caller.userId, apiKeyId: null },
    status: result.ok ? 200 : LIVE_TEST_FAILURE_STATUS,
    error: result.ok ? null : result.failure,
    errorDetail: result.ok ? null : failureDetailField(record.failure),
    latencyMs: result.latencyMs,
    upstream: provider.name,
    providerId: provider.id,
    credentialId,
    units: null,
    now,
  });
  appendCapabilityEvent({
    capabilityId: provider.capability_id,
    providerId: provider.id,
    credentialId,
    label: result.credentialLabel,
    kind: 'provider_tested',
    detail: result.ok ? 'live test passed' : `live test failed: ${result.failure ?? 'unknown'}`,
    actor: `user:${caller.userId ?? 'unknown'}`,
    now,
  });
}
