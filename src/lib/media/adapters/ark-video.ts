/**
 * Seedance video generation on ARK (spec §4.2, `ark_video_payload.py`).
 *
 * `buildRequest` is the create call and `buildPoll` the status call. Reference images and
 * frames arrive already resolved (a URL or a `data:` URI); `normalize` checks them against
 * the SSRF rules before a paid request is built (L-5). Everything model-dependent - the
 * allowed modes, resolutions, reference count - is judged by `supports`, so a request that
 * one upstream instance cannot serve may still be routed to another.
 */

import { authHeadersFor, requirePreset } from '../presets';
import {
  MODEL_ID_PATTERN,
  PROMPT_MAX_CHARS,
  VIDEO_ASPECT_RATIOS,
  VIDEO_DURATION,
  VIDEO_MAX_IMAGES,
  VIDEO_MODES,
  VIDEO_RESOLUTIONS,
} from '../limits';
import { findVideoModelSpec, resolveDefaultVideoModelId } from './ark-video-specs';
import type { VideoModelSpec } from './ark-video-specs';
import { validateImageReference } from './image-reference';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
  CapabilityAdapter,
  PollOutcome,
  VideoGenerationInput,
  VideoMode,
  VideoSubmission,
} from './types';
import {
  invalidRequest,
  invalidResponse,
  parseJsonRecord,
  pickRecord,
  pickString,
  readBooleanField,
  readChoiceField,
  readIntegerField,
  readOpaqueStringField,
  readTextField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const ARK_VIDEO_PRESET_ID = 'ark-seedance';
export const ARK_VIDEO_PATH = '/api/v3/contents/generations/tasks';

const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL_ID_REGEXP = new RegExp(MODEL_ID_PATTERN);
const MAX_REFERENCE_MODE_IMAGES = 4;
const MAX_DESCRIPTION_MODE_IMAGES = 2;
const FAILURE_CODE = /^[A-Za-z0-9_.-]{1,64}$/;
const FAILED_STATES: ReadonlySet<string> = new Set(['failed', 'cancelled', 'canceled', 'error']);
const EXPIRED_STATES: ReadonlySet<string> = new Set(['expired', 'timeout']);

/** Whether `value` has the shape of an ARK task id. */
export function isValidTaskId(value: unknown): value is string {
  return typeof value === 'string' && TASK_ID_PATTERN.test(value);
}

/* ------------------------------------------------------------------ *
 * normalize
 * ------------------------------------------------------------------ */

interface FrameFields {
  mode: VideoMode;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  referenceImageUrls?: string[];
}

function readFrameUrl(body: JsonRecord, field: string): string | undefined {
  const value = readOpaqueStringField(body, field);
  return value === undefined ? undefined : validateImageReference(value, field);
}

function readReferenceList(body: JsonRecord): string[] {
  const value = body.referenceImageUrls;
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw invalidRequest('referenceImageUrls must be an array', 'referenceImageUrls');
  }
  if (value.length > VIDEO_MAX_IMAGES) {
    throw invalidRequest(
      `referenceImageUrls must hold at most ${VIDEO_MAX_IMAGES} images`,
      'referenceImageUrls',
    );
  }
  const checked = value.map((item) =>
    validateImageReference(typeof item === 'string' ? item.trim() : item, 'referenceImageUrls'),
  );
  return Array.from(new Set(checked));
}

function resolveKeyframes(
  first: string | undefined,
  last: string | undefined,
  refs: string[],
): FrameFields {
  if (first === undefined) {
    throw invalidRequest('firstFrameUrl is required in keyframe mode', 'firstFrameUrl');
  }
  if (refs.length > 0) {
    throw invalidRequest('referenceImageUrls is not used in keyframe mode', 'referenceImageUrls');
  }
  const frames: FrameFields = { mode: 'keyframe', firstFrameUrl: first };
  if (last !== undefined) frames.lastFrameUrl = last;
  return frames;
}

function resolveDescriptionFrames(refs: string[]): FrameFields {
  if (refs.length > MAX_DESCRIPTION_MODE_IMAGES) {
    throw invalidRequest(
      `referenceImageUrls may hold at most ${MAX_DESCRIPTION_MODE_IMAGES} images here`,
      'referenceImageUrls',
    );
  }
  const [first, last] = refs;
  // A description request that brings images is a keyframe request in all but name.
  if (first === undefined) return { mode: 'description' };
  const frames: FrameFields = { mode: 'keyframe', firstFrameUrl: first };
  if (last !== undefined) frames.lastFrameUrl = last;
  return frames;
}

/** The role-normalised image fields of the request (spec §4.2, `normalize_images`). */
function resolveFrames(
  mode: VideoMode,
  first: string | undefined,
  last: string | undefined,
  refs: string[],
): FrameFields {
  if (mode === 'keyframe') return resolveKeyframes(first, last, refs);
  if (first !== undefined) {
    throw invalidRequest('firstFrameUrl requires keyframe mode', 'firstFrameUrl');
  }
  if (last !== undefined) {
    throw invalidRequest('lastFrameUrl requires keyframe mode', 'lastFrameUrl');
  }
  if (mode === 'description') return resolveDescriptionFrames(refs);
  if (refs.length < 1 || refs.length > MAX_REFERENCE_MODE_IMAGES) {
    throw invalidRequest(
      `referenceImageUrls must hold 1 to ${MAX_REFERENCE_MODE_IMAGES} images in reference mode`,
      'referenceImageUrls',
    );
  }
  return { mode, referenceImageUrls: refs };
}

function resolveVideoModel(body: JsonRecord, ctx: AdapterContext): string {
  const requested = readTextField(body, 'model', { maxLength: 128, required: false });
  const model = requested ?? resolveDefaultVideoModelId(ctx.params);
  if (!MODEL_ID_REGEXP.test(model)) {
    throw invalidRequest('model has an unsupported format', 'model');
  }
  return model;
}

function normalizeVideoRequest(raw: unknown, ctx: AdapterContext): VideoGenerationInput {
  const body = requireBody(raw);
  const frames = resolveFrames(
    readChoiceField(body, 'mode', VIDEO_MODES, 'description'),
    readFrameUrl(body, 'firstFrameUrl'),
    readFrameUrl(body, 'lastFrameUrl'),
    readReferenceList(body),
  );
  return {
    prompt: readTextField(body, 'prompt', { maxLength: PROMPT_MAX_CHARS, required: true }),
    model: resolveVideoModel(body, ctx),
    duration: readIntegerField(body, 'duration', {
      min: VIDEO_DURATION.min,
      max: VIDEO_DURATION.max,
      fallback: VIDEO_DURATION.default,
    }),
    aspectRatio: readChoiceField(body, 'aspectRatio', VIDEO_ASPECT_RATIOS, '16:9'),
    resolution: readChoiceField(body, 'resolution', VIDEO_RESOLUTIONS, '720p'),
    watermark: readBooleanField(body, 'watermark', false),
    cameraFixed: readBooleanField(body, 'cameraFixed', false),
    ...frames,
  };
}

/* ------------------------------------------------------------------ *
 * supports
 * ------------------------------------------------------------------ */

/**
 * The first request field a model cannot honour, or `null` when it can serve the request.
 * Pure: the same table the console and `limits.models` read.
 */
export function findSpecMismatch(input: VideoGenerationInput, spec: VideoModelSpec): string | null {
  if (!spec.modes.includes(input.mode)) return 'mode';
  if (!spec.resolutions.includes(input.resolution)) return 'resolution';
  if (input.lastFrameUrl !== undefined && !spec.supportsLastFrame) return 'lastFrameUrl';
  const referenceCount = input.referenceImageUrls?.length ?? 0;
  if (input.mode === 'reference' && referenceCount > spec.maxRefImages) return 'referenceImageUrls';
  if (input.cameraFixed && !spec.supportsCameraFixed) return 'cameraFixed';
  return null;
}

/**
 * The first field an upstream instance cannot serve (`model` when it does not offer the
 * model at all), for an error message that names what to change.
 */
export function findUnsupportedVideoField(
  input: VideoGenerationInput,
  params: Readonly<Record<string, unknown>>,
): string | null {
  const spec = findVideoModelSpec(params, input.model);
  return spec === undefined ? 'model' : findSpecMismatch(input, spec);
}

/* ------------------------------------------------------------------ *
 * buildRequest
 * ------------------------------------------------------------------ */

interface RoledImage {
  url: string;
  role: 'first_frame' | 'last_frame' | 'reference_image';
}

function listRoledImages(input: VideoGenerationInput): RoledImage[] {
  if (input.mode === 'reference') {
    return (input.referenceImageUrls ?? []).map((url) => ({ url, role: 'reference_image' }));
  }
  const { firstFrameUrl, lastFrameUrl } = input;
  const images: RoledImage[] = [];
  if (firstFrameUrl !== undefined) images.push({ url: firstFrameUrl, role: 'first_frame' });
  if (lastFrameUrl !== undefined) images.push({ url: lastFrameUrl, role: 'last_frame' });
  return images;
}

/**
 * The create-task body. `ratio` follows the picture when there is one (except in reference
 * mode), `generate_audio: false` is sent for every `seedance_2*` profile, and
 * `camera_fixed: true` only when it was asked for and the model supports it.
 */
export function buildVideoCreateBody(
  input: VideoGenerationInput,
  spec: VideoModelSpec,
): Record<string, unknown> {
  const images = listRoledImages(input);
  const content = [
    { type: 'text', text: input.prompt },
    ...images.map(({ url, role }) => ({ type: 'image_url', image_url: { url }, role })),
  ];
  const hasAdaptiveRatio = images.length > 0 && input.mode !== 'reference';
  const body: Record<string, unknown> = {
    model: input.model,
    content,
    duration: input.duration,
    ratio: hasAdaptiveRatio ? 'adaptive' : input.aspectRatio,
    resolution: input.resolution,
    watermark: input.watermark,
  };
  if (spec.profile.startsWith('seedance_2')) body.generate_audio = false;
  if (input.cameraFixed && spec.supportsCameraFixed) body.camera_fixed = true;
  return body;
}

function buildCreateRequest(input: VideoGenerationInput, ctx: AdapterContext): BuiltRequest {
  const spec = findVideoModelSpec(ctx.params, input.model);
  if (spec === undefined) throw invalidRequest('this upstream does not offer the model', 'model');
  return {
    method: 'POST',
    path: ARK_VIDEO_PATH,
    headers: {
      ...authHeadersFor(requirePreset(ARK_VIDEO_PRESET_ID), ctx.secret, ctx.params),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(buildVideoCreateBody(input, spec)),
  };
}

function buildPollRequest(taskId: string, ctx: AdapterContext): BuiltRequest {
  if (!isValidTaskId(taskId)) throw new Error('the stored upstream task id is malformed');
  return {
    method: 'GET',
    path: `${ARK_VIDEO_PATH}/${taskId}`,
    headers: authHeadersFor(requirePreset(ARK_VIDEO_PRESET_ID), ctx.secret, ctx.params),
  };
}

/* ------------------------------------------------------------------ *
 * interpret
 * ------------------------------------------------------------------ */

function interpretCreate(res: AdapterResponse): VideoSubmission {
  const id = parseJsonRecord(res.body, 'the task creation response').id;
  if (!isValidTaskId(id)) throw invalidResponse('the task creation response has no usable id');
  return { taskId: id };
}

function describeFailure(body: JsonRecord): string {
  const code = pickString(pickRecord(body, 'error') ?? {}, 'code');
  return code !== null && FAILURE_CODE.test(code)
    ? `the upstream task failed (${code})`
    : 'the upstream task failed';
}

function readResultUrl(body: JsonRecord): string {
  const url = pickString(pickRecord(body, 'content') ?? {}, 'video_url');
  if (url === null || !/^https?:\/\//i.test(url)) {
    throw invalidResponse('the finished task has no usable video_url');
  }
  return url;
}

function interpretPoll(res: AdapterResponse): PollOutcome {
  const body = parseJsonRecord(res.body, 'the task status response');
  const status = typeof body.status === 'string' ? body.status.toLowerCase() : '';
  if (status === 'queued') return { state: 'queued' };
  if (status === 'running') return { state: 'running' };
  if (status === 'succeeded') return { state: 'succeeded', resultUrl: readResultUrl(body) };
  if (FAILED_STATES.has(status)) return { state: 'failed', message: describeFailure(body) };
  if (EXPIRED_STATES.has(status)) return { state: 'expired' };
  throw invalidResponse('the task status response has an unknown status');
}

export const arkVideoAdapter: CapabilityAdapter<VideoGenerationInput, VideoSubmission> = {
  presetId: ARK_VIDEO_PRESET_ID,
  normalize: normalizeVideoRequest,
  supports: (input, ctx) => findUnsupportedVideoField(input, ctx.params) === null,
  buildRequest: buildCreateRequest,
  interpretResponse: interpretCreate,
  buildPoll: buildPollRequest,
  interpretPoll,
};
