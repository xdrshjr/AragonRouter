/**
 * The Studio's form logic, free of React so every rule can be asserted on its own: the initial
 * values, what a form may submit, which video modes a model allows, how a library asset fills a
 * reference or a frame, and the request body each form turns into.
 *
 * Validation here is a courtesy that spares a round trip and a quota unit; the gateway checks
 * every field again, so these rules only have to be a subset of the server's, never a copy.
 */

import type { JobDto } from '@/components/console/capability-types';
import type {
  ImageGenerationRequest,
  SearchKind,
  SearchRequest,
  SpeechRequest,
  VideoGenerationRequest,
} from '@/components/console/api';
import type {
  ImageLimits,
  SearchLimits,
  SpeechLimits,
  VideoLimits,
  VideoMode,
  VideoModelView,
} from '@/components/console/media/studio-limits';
import { VIDEO_MODES } from '@/components/console/media/studio-limits';

/** A stable reason a field cannot be submitted; the component maps it to copy. */
export type FormIssue =
  | 'promptRequired'
  | 'promptTooLong'
  | 'referenceInvalid'
  | 'modeUnsupported'
  | 'firstFrameRequired'
  | 'frameInvalid'
  | 'referencesRequired'
  | 'referencesTooMany'
  | 'textRequired'
  | 'textTooLong'
  | 'queryRequired'
  | 'queryTooLong';

/** The one site-asset path a "use as" action writes into a form (spec 5.7.A, RV-10). */
const ASSET_PATH = /^\/api\/v1\/media\/assets\/[A-Za-z0-9_-]{1,128}$/;
const DATA_IMAGE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const HTTP_URL = /^https?:\/\/\S+$/i;

/** The longest search query the catalogue accepts. */
export const SEARCH_QUERY_MAX_CHARS = 200;

/** Largest file the browser will read into a data URI (the request body is capped at 8 MB). */
export const REFERENCE_UPLOAD_MAX_BYTES = 3 * 1024 * 1024;

/**
 * Whether `value` is something a reference field may hold: one of this site's own asset paths,
 * an `http(s)` link, or an inline image. An empty value is fine (the field is optional).
 */
export function isAcceptableReference(value: string): boolean {
  const text = value.trim();
  if (text.length === 0) return true;
  return ASSET_PATH.test(text) || HTTP_URL.test(text) || DATA_IMAGE.test(text);
}

const UPLOAD_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Why a picked file cannot become a reference image, or `null` when it can. */
export function checkUploadFile(file: {
  size: number;
  type: string;
}): 'tooLarge' | 'unsupported' | null {
  if (!UPLOAD_TYPES.includes(file.type)) return 'unsupported';
  return file.size > REFERENCE_UPLOAD_MAX_BYTES ? 'tooLarge' : null;
}

/* ------------------------------------------------------------------ *
 * Images
 * ------------------------------------------------------------------ */

export interface ImageForm {
  prompt: string;
  size: string;
  count: number;
  watermark: boolean;
  referenceImage: string;
}

export type ImageIssues = Partial<Record<'prompt' | 'referenceImage', FormIssue>>;

/** A fresh image form at the limits' own defaults. */
export function initialImageForm(limits: ImageLimits): ImageForm {
  return {
    prompt: '',
    size: limits.defaultSize ?? '',
    count: 1,
    watermark: limits.watermarkDefault,
    referenceImage: '',
  };
}

/** Prompt and reference rules of the image form. */
export function validateImageForm(form: ImageForm, limits: ImageLimits): ImageIssues {
  const issues: ImageIssues = {};
  const prompt = form.prompt.trim();
  if (prompt.length === 0) issues.prompt = 'promptRequired';
  else if (prompt.length > limits.promptMaxChars) issues.prompt = 'promptTooLong';
  if (!isAcceptableReference(form.referenceImage)) issues.referenceImage = 'referenceInvalid';
  return issues;
}

/** `count` clamped into what the limits allow. */
export function clampImageCount(count: number, limits: ImageLimits): number {
  if (!Number.isFinite(count)) return 1;
  return Math.min(Math.max(1, Math.trunc(count)), limits.maxCount);
}

/** The request body of the image form; empty optional fields are left out, not sent blank. */
export function buildImageRequest(form: ImageForm, limits: ImageLimits): ImageGenerationRequest {
  const request: ImageGenerationRequest = {
    prompt: form.prompt.trim(),
    count: clampImageCount(form.count, limits),
    watermark: form.watermark,
  };
  if (form.size.length > 0) request.size = form.size;
  const reference = form.referenceImage.trim();
  if (reference.length > 0 && limits.maxReferenceImages > 0) request.referenceImage = reference;
  return request;
}

/** "Use as reference image": the asset's own URL becomes the form's reference. */
export function applyImageReference(form: ImageForm, url: string): ImageForm {
  return { ...form, referenceImage: url };
}

/* ------------------------------------------------------------------ *
 * Video
 * ------------------------------------------------------------------ */

export interface VideoForm {
  prompt: string;
  model: string;
  mode: VideoMode;
  duration: number;
  resolution: string;
  aspectRatio: string;
  watermark: boolean;
  cameraFixed: boolean;
  firstFrame: string;
  lastFrame: string;
  references: string[];
}

export type VideoField = 'prompt' | 'mode' | 'firstFrame' | 'lastFrame' | 'references';
export type VideoIssues = Partial<Record<VideoField, FormIssue>>;

/** Why a mode is greyed out for the selected model. */
export type ModeBlockReason = 'modelLacksMode' | 'noReferenceImages';

export interface ModeOption {
  mode: VideoMode;
  available: boolean;
  reason: ModeBlockReason | null;
}

/** What the selected model and mode allow: the AC-3 table, evaluated for one form state. */
export interface VideoConstraints {
  modes: ModeOption[];
  resolutions: string[];
  canUseLastFrame: boolean;
  maxReferences: number;
  canFixCamera: boolean;
  /** With a start frame the picture decides the ratio, so the picker is informational. */
  isAspectFollowingFrame: boolean;
}

const PREFERRED_RESOLUTION = '720p';
const PREFERRED_ASPECT_RATIO = '16:9';

/** The model of `limits` with this id. */
export function findVideoModel(limits: VideoLimits, id: string): VideoModelView | undefined {
  return limits.models.find((model) => model.id === id);
}

function modeOption(model: VideoModelView | undefined, mode: VideoMode): ModeOption {
  if (model === undefined || !model.modes.includes(mode)) {
    return { mode, available: false, reason: 'modelLacksMode' };
  }
  if (mode === 'reference' && model.maxRefImages < 1) {
    return { mode, available: false, reason: 'noReferenceImages' };
  }
  return { mode, available: true, reason: null };
}

/** Evaluate the model/profile table for one model and mode. */
export function resolveVideoConstraints(
  model: VideoModelView | undefined,
  mode: VideoMode,
): VideoConstraints {
  return {
    modes: VIDEO_MODES.map((entry) => modeOption(model, entry)),
    resolutions: model?.resolutions ?? [],
    canUseLastFrame: model?.supportsLastFrame === true,
    maxReferences: model?.maxRefImages ?? 0,
    canFixCamera: model?.supportsCameraFixed === true,
    isAspectFollowingFrame: mode === 'keyframe',
  };
}

function pickPreferred(options: readonly string[], preferred: string, current: string): string {
  if (options.includes(current)) return current;
  if (options.includes(preferred)) return preferred;
  return options[0] ?? '';
}

/** A fresh video form on the first model the table lists. */
export function initialVideoForm(limits: VideoLimits): VideoForm {
  const model = limits.models[0];
  const modes = resolveVideoConstraints(model, 'description').modes;
  const mode = modes.find((option) => option.available)?.mode ?? 'description';
  return {
    prompt: '',
    model: model?.id ?? '',
    mode,
    duration: limits.durationDefault,
    resolution: pickPreferred(model?.resolutions ?? [], PREFERRED_RESOLUTION, ''),
    aspectRatio: pickPreferred(limits.aspectRatios, PREFERRED_ASPECT_RATIO, ''),
    watermark: false,
    cameraFixed: false,
    firstFrame: '',
    lastFrame: '',
    references: [],
  };
}

/**
 * Bring a form back inside the table after the model or the mode changed: a resolution the
 * new model lacks, a last frame it cannot use, more references than it takes. Values the user
 * typed that still fit are left alone.
 */
export function reconcileVideoForm(form: VideoForm, limits: VideoLimits): VideoForm {
  const model = findVideoModel(limits, form.model) ?? limits.models[0];
  if (model === undefined) return form;
  const constraints = resolveVideoConstraints(model, form.mode);
  const current = constraints.modes.find((option) => option.mode === form.mode);
  const fallbackMode = constraints.modes.find((option) => option.available)?.mode ?? form.mode;
  return {
    ...form,
    model: model.id,
    mode: current?.available === true ? form.mode : fallbackMode,
    duration: Math.min(limits.durationMax, Math.max(limits.durationMin, form.duration)),
    resolution: pickPreferred(model.resolutions, PREFERRED_RESOLUTION, form.resolution),
    aspectRatio: pickPreferred(limits.aspectRatios, PREFERRED_ASPECT_RATIO, form.aspectRatio),
    cameraFixed: form.cameraFixed && constraints.canFixCamera,
    lastFrame: constraints.canUseLastFrame ? form.lastFrame : '',
    references: form.references.slice(0, constraints.maxReferences),
  };
}

function validateKeyframes(form: VideoForm, issues: VideoIssues): void {
  if (form.firstFrame.trim().length === 0) issues.firstFrame = 'firstFrameRequired';
  else if (!isAcceptableReference(form.firstFrame)) issues.firstFrame = 'frameInvalid';
  if (!isAcceptableReference(form.lastFrame)) issues.lastFrame = 'frameInvalid';
}

function validateReferences(form: VideoForm, maxReferences: number, issues: VideoIssues): void {
  const filled = form.references.map((value) => value.trim()).filter((value) => value.length > 0);
  if (filled.length === 0) issues.references = 'referencesRequired';
  else if (filled.length > maxReferences) issues.references = 'referencesTooMany';
  else if (!filled.every(isAcceptableReference)) issues.references = 'frameInvalid';
}

/** Every rule of the video form for the selected model and mode. */
export function validateVideoForm(form: VideoForm, limits: VideoLimits): VideoIssues {
  const issues: VideoIssues = {};
  const prompt = form.prompt.trim();
  if (prompt.length === 0) issues.prompt = 'promptRequired';
  else if (prompt.length > limits.promptMaxChars) issues.prompt = 'promptTooLong';
  const model = findVideoModel(limits, form.model);
  const constraints = resolveVideoConstraints(model, form.mode);
  const option = constraints.modes.find((entry) => entry.mode === form.mode);
  if (option === undefined || !option.available) {
    issues.mode = 'modeUnsupported';
    return issues;
  }
  if (form.mode === 'keyframe') validateKeyframes(form, issues);
  if (form.mode === 'reference') validateReferences(form, constraints.maxReferences, issues);
  return issues;
}

function nonEmpty(values: readonly string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

/** The request body of the video form: only the fields the chosen mode actually uses. */
export function buildVideoRequest(form: VideoForm, limits: VideoLimits): VideoGenerationRequest {
  const model = findVideoModel(limits, form.model);
  const request: VideoGenerationRequest = {
    prompt: form.prompt.trim(),
    model: form.model,
    mode: form.mode,
    duration: form.duration,
    resolution: form.resolution,
    aspectRatio: form.aspectRatio,
    watermark: form.watermark,
  };
  if (form.cameraFixed && model?.supportsCameraFixed === true) request.cameraFixed = true;
  if (form.mode === 'keyframe') {
    request.firstFrameUrl = form.firstFrame.trim();
    const last = form.lastFrame.trim();
    if (last.length > 0 && model?.supportsLastFrame === true) request.lastFrameUrl = last;
  }
  if (form.mode === 'reference') request.referenceImageUrls = nonEmpty(form.references);
  return request;
}

export type FrameTarget = 'firstFrame' | 'lastFrame';

export type FrameHandoff =
  | { applied: true; form: VideoForm }
  | { applied: false; reason: 'modeUnsupported' | 'lastFrameUnsupported' };

/**
 * "Use as first / last frame": switch to the start-and-end-frame mode and put the asset's own
 * URL into that frame. Refused, with the reason, when the selected model cannot do it - the
 * caller says so instead of silently dropping the image.
 */
export function applyFrameHandoff(
  form: VideoForm,
  target: FrameTarget,
  url: string,
  limits: VideoLimits,
): FrameHandoff {
  const model = findVideoModel(limits, form.model);
  const constraints = resolveVideoConstraints(model, 'keyframe');
  if (constraints.modes.find((option) => option.mode === 'keyframe')?.available !== true) {
    return { applied: false, reason: 'modeUnsupported' };
  }
  if (target === 'lastFrame' && !constraints.canUseLastFrame) {
    return { applied: false, reason: 'lastFrameUnsupported' };
  }
  return { applied: true, form: { ...form, mode: 'keyframe', [target]: url } };
}

/** "Submit again with the same settings": refill the form from a finished job. */
export function applyJobSettings(form: VideoForm, job: JobDto, limits: VideoLimits): VideoForm {
  const model = findVideoModel(limits, job.model ?? '') ?? findVideoModel(limits, form.model);
  const mode = VIDEO_MODES.find((entry) => entry === job.params.mode) ?? form.mode;
  const next: VideoForm = {
    ...form,
    prompt: job.params.prompt ?? form.prompt,
    model: model?.id ?? form.model,
    mode,
    duration: job.params.duration ?? form.duration,
    resolution: job.params.resolution ?? form.resolution,
    aspectRatio: job.params.aspectRatio ?? form.aspectRatio,
  };
  return reconcileVideoForm(next, limits);
}

/* ------------------------------------------------------------------ *
 * Speech
 * ------------------------------------------------------------------ */

export interface SpeechForm {
  text: string;
  voice: string;
  speed: number;
}

export type SpeechIssues = Partial<Record<'text', FormIssue>>;

/** A fresh voice form on the limits' default voice and speed. */
export function initialSpeechForm(limits: SpeechLimits): SpeechForm {
  return { text: '', voice: limits.defaultVoice ?? '', speed: limits.speedDefault };
}

/** The quota units a text costs: one per started thousand characters. */
export function speechQuotaUnits(text: string): number {
  return text.trim().length === 0 ? 0 : Math.ceil(text.length / 1000);
}

/** Text rules of the voice form. */
export function validateSpeechForm(form: SpeechForm, limits: SpeechLimits): SpeechIssues {
  if (form.text.trim().length === 0) return { text: 'textRequired' };
  if (form.text.length > limits.maxChars) return { text: 'textTooLong' };
  return {};
}

/** The request body of the voice form; the Studio always asks for a stored clip. */
export function buildSpeechRequest(form: SpeechForm, limits: SpeechLimits): SpeechRequest {
  const speed = Math.min(limits.speedMax, Math.max(limits.speedMin, form.speed));
  const request: SpeechRequest = { text: form.text, speed, response: 'url' };
  if (form.voice.length > 0) request.voice = form.voice;
  return request;
}

/* ------------------------------------------------------------------ *
 * Search
 * ------------------------------------------------------------------ */

export type FilterGroup = 'orientation' | 'color' | 'orderBy' | 'audioType' | 'sort' | 'duration';

/** The filter groups each kind of search offers, in display order. */
export const SEARCH_FILTER_GROUPS: Readonly<Record<SearchKind, readonly FilterGroup[]>> = {
  images: ['orientation', 'color', 'orderBy'],
  videos: ['orientation'],
  sounds: ['audioType', 'sort', 'duration'],
};

export type SearchFilters = Partial<Record<FilterGroup, string>>;

export const DURATION_PRESETS = ['under10', 'to60', 'to300', 'over300'] as const;

interface DurationRange {
  min?: number;
  max?: number;
}

const DURATION_RANGES: Readonly<Record<string, DurationRange>> = {
  under10: { max: 10 },
  to60: { min: 10, max: 60 },
  to300: { min: 60, max: 300 },
  over300: { min: 300 },
};

/** The values one filter group offers, read from `limits` and nowhere else. */
export function filterOptions(group: FilterGroup, limits: SearchLimits): string[] {
  switch (group) {
    case 'orientation':
      return limits.orientations;
    case 'color':
      return limits.colors;
    case 'orderBy':
      return limits.orderBy;
    case 'audioType':
      return limits.audioTypes;
    case 'sort':
      return limits.sorts;
    case 'duration':
      return limits.durationMaxSeconds > 0 ? [...DURATION_PRESETS] : [];
  }
}

/** Query rules: a catalogue search needs words, and the catalogue caps their length. */
export function validateSearchQuery(query: string): FormIssue | null {
  const text = query.trim();
  if (text.length === 0) return 'queryRequired';
  return text.length > SEARCH_QUERY_MAX_CHARS ? 'queryTooLong' : null;
}

export interface SearchRequestInput {
  kind: SearchKind;
  query: string;
  filters: SearchFilters;
  cursor: string | null;
  limits: SearchLimits;
}

function pickFilter(
  filters: SearchFilters,
  group: FilterGroup,
  allowed: readonly string[],
): string | undefined {
  const value = filters[group];
  return value !== undefined && allowed.includes(value) ? value : undefined;
}

function applyDurationFilter(request: SearchRequest, preset: string | undefined): void {
  const range = preset === undefined ? undefined : DURATION_RANGES[preset];
  if (range === undefined) return;
  if (range.min !== undefined) request.minDurationSeconds = range.min;
  if (range.max !== undefined) request.maxDurationSeconds = range.max;
}

/** The request body of one search page, with only the filters this kind offers. */
export function buildSearchRequest(input: SearchRequestInput): SearchRequest {
  const { kind, filters, limits } = input;
  const request: SearchRequest = { query: input.query.trim(), perPage: limits.perPageDefault };
  if (input.cursor !== null) request.cursor = input.cursor;
  const groups = SEARCH_FILTER_GROUPS[kind];
  const pick = (group: FilterGroup): string | undefined =>
    groups.includes(group) ? pickFilter(filters, group, filterOptions(group, limits)) : undefined;
  const orientation = pick('orientation');
  const color = pick('color');
  const orderBy = pick('orderBy');
  const audioType = pick('audioType');
  const sort = pick('sort');
  if (orientation !== undefined) request.orientation = orientation;
  if (color !== undefined) request.color = color;
  if (orderBy !== undefined) request.orderBy = orderBy;
  if (audioType !== undefined) request.audioType = audioType;
  if (sort !== undefined) request.sort = sort;
  if (groups.includes('duration')) applyDurationFilter(request, filters.duration);
  return request;
}
