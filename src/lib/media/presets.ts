/**
 * Provider presets (spec §5.6): one static declaration per supported upstream product.
 *
 * A preset is everything the gateway needs to know about a product *except* how to translate
 * a request (that is the adapter's job): its default host, how it wants the key, how to prove
 * a key with one cheap request, which form fields an administrator fills in, and which CDN
 * hosts a search result may be saved from. The console renders its upstream form and the
 * probe module builds its request from these rows, so adding a vendor never touches either.
 */

import { ProviderValidationError } from './errors';
import {
  CUSTOM_MODEL_CHOICE,
  CUSTOM_MODEL_PATTERN_SOURCE,
  CUSTOM_VIDEO_PROFILES,
  DEFAULT_VIDEO_MODEL,
  VIDEO_MODEL_IDS,
} from './adapters/ark-video-specs';
import {
  DEFAULT_TTS_RESOURCE_ID,
  TTS_RESOURCE_IDS,
  VOICE_ID_PATTERN,
} from './adapters/volcano-tts-voices';
import { DEFAULT_IMAGE_MODEL, MODEL_ID_PATTERN } from './limits';
import type { CapabilityId, ParamField, ProviderPreset } from './types';

const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com';

const SEEDREAM_PARAMS: readonly ParamField[] = [
  {
    name: 'defaultModel',
    kind: 'text',
    labelKey: 'defaultModel',
    required: true,
    default: DEFAULT_IMAGE_MODEL,
    pattern: MODEL_ID_PATTERN,
  },
];

const SEEDANCE_PARAMS: readonly ParamField[] = [
  {
    name: 'defaultModel',
    kind: 'choice',
    labelKey: 'defaultModel',
    required: true,
    default: DEFAULT_VIDEO_MODEL,
    choices: [...VIDEO_MODEL_IDS, CUSTOM_MODEL_CHOICE],
  },
  {
    name: 'customModel',
    kind: 'text',
    labelKey: 'customModel',
    required: false,
    pattern: CUSTOM_MODEL_PATTERN_SOURCE,
    requiredWhen: { field: 'defaultModel', equals: CUSTOM_MODEL_CHOICE },
  },
  {
    name: 'customProfile',
    kind: 'choice',
    labelKey: 'customProfile',
    required: false,
    default: 'text_only',
    choices: CUSTOM_VIDEO_PROFILES,
  },
];

const TTS_PARAMS: readonly ParamField[] = [
  {
    name: 'resourceId',
    kind: 'choice',
    labelKey: 'resourceId',
    required: true,
    default: DEFAULT_TTS_RESOURCE_ID,
    choices: TTS_RESOURCE_IDS,
  },
  {
    name: 'defaultVoice',
    kind: 'text',
    labelKey: 'defaultVoice',
    required: false,
    pattern: VOICE_ID_PATTERN,
  },
];

/** The six presets of the first tranche, in capability order. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'ark-seedream',
    capabilityId: 'ai_image',
    labelKey: 'arkSeedream',
    defaultBaseUrl: ARK_BASE_URL,
    authStyle: 'bearer',
    verifyLevel: 'free',
    // A deliberately invalid body: a key that is accepted answers 400/422 for free.
    probe: {
      kind: 'http',
      method: 'POST',
      path: '/api/v3/images/generations',
      body: JSON.stringify({ model: DEFAULT_IMAGE_MODEL, prompt: '' }),
      extraOkStatuses: [400, 422],
      statusOutcomes: { 403: 'not_entitled' },
    },
    params: SEEDREAM_PARAMS,
    assetHostSuffixes: [],
    docsUrl: 'https://www.volcengine.com/docs/82379',
  },
  {
    id: 'ark-seedance',
    capabilityId: 'ai_video',
    labelKey: 'arkSeedance',
    defaultBaseUrl: ARK_BASE_URL,
    authStyle: 'bearer',
    verifyLevel: 'free',
    probe: {
      kind: 'http',
      method: 'GET',
      path: '/api/v3/contents/generations/tasks',
      query: { page_size: 1 },
      statusOutcomes: { 403: 'not_entitled' },
    },
    params: SEEDANCE_PARAMS,
    assetHostSuffixes: [],
    docsUrl: 'https://www.volcengine.com/docs/82379',
  },
  {
    id: 'volcano-tts',
    capabilityId: 'tts',
    labelKey: 'volcanoTts',
    defaultBaseUrl: 'https://openspeech.bytedance.com',
    authStyle: 'x-api-key',
    verifyLevel: 'billed_minimal',
    probe: { kind: 'synthesis' },
    params: TTS_PARAMS,
    assetHostSuffixes: [],
    docsUrl: 'https://www.volcengine.com/docs/6561',
  },
  {
    id: 'unsplash',
    capabilityId: 'image_search',
    labelKey: 'unsplash',
    defaultBaseUrl: 'https://api.unsplash.com',
    authStyle: 'client-id',
    verifyLevel: 'free',
    // Unsplash answers a rate limit with 403, not 429.
    probe: {
      kind: 'http',
      method: 'GET',
      path: '/search/photos',
      query: { query: 'nature', per_page: 1 },
      statusOutcomes: { 403: 'rate_limited' },
    },
    params: [],
    assetHostSuffixes: ['images.unsplash.com', 'plus.unsplash.com'],
    downloadLocationPath: '^/photos/[A-Za-z0-9_-]{1,64}/download$',
    docsUrl: 'https://unsplash.com/documentation#search-photos',
  },
  {
    id: 'pexels',
    capabilityId: 'video_search',
    labelKey: 'pexels',
    defaultBaseUrl: 'https://api.pexels.com',
    authStyle: 'bare',
    verifyLevel: 'free',
    probe: {
      kind: 'http',
      method: 'GET',
      path: '/videos/search',
      query: { query: 'nature', per_page: 1 },
    },
    params: [],
    assetHostSuffixes: ['videos.pexels.com', 'images.pexels.com'],
    docsUrl: 'https://www.pexels.com/api/documentation/#videos-search',
  },
  {
    id: 'freesound',
    capabilityId: 'audio_search',
    labelKey: 'freesound',
    defaultBaseUrl: 'https://freesound.org/apiv2',
    authStyle: 'token',
    verifyLevel: 'free',
    probe: {
      kind: 'http',
      method: 'GET',
      path: '/search/text/',
      query: { query: 'rain', page_size: 1 },
    },
    params: [],
    assetHostSuffixes: ['freesound.org', 'cdn.freesound.org'],
    docsUrl: 'https://freesound.org/docs/api/resources_apiv2.html#search-resources',
  },
];

/** The preset with this id, or `undefined` when there is none. */
export function getPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

/**
 * The preset with this id.
 *
 * @throws Error when the id is unknown; callers hold an id that already passed validation,
 *   so a miss is a programming error, not a user error.
 */
export function requirePreset(id: string): ProviderPreset {
  const preset = getPreset(id);
  if (!preset) throw new Error(`unknown provider preset "${id}"`);
  return preset;
}

/** The presets that can serve one capability. */
export function presetsFor(capabilityId: CapabilityId): ProviderPreset[] {
  return PROVIDER_PRESETS.filter((preset) => preset.capabilityId === capabilityId);
}

function resolveResourceId(
  preset: ProviderPreset,
  params: Readonly<Record<string, unknown>>,
): string {
  const configured = params.resourceId;
  if (typeof configured === 'string' && configured.length > 0) return configured;
  const declared = preset.params.find((field) => field.name === 'resourceId')?.default;
  return declared ?? DEFAULT_TTS_RESOURCE_ID;
}

/**
 * The authentication headers of one call. The only place they are shaped, so an adapter
 * and a credential probe can never disagree about how an upstream wants its key.
 * `X-Api-Connect-Id` (a fresh uuid per call) is left to the caller.
 *
 * @param preset the upstream product
 * @param secret the decrypted credential; it never leaves this process except in a header
 * @param params the instance's preset parameters (the TTS `resourceId` header comes from here)
 */
export function authHeadersFor(
  preset: ProviderPreset,
  secret: string,
  params: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  switch (preset.authStyle) {
    case 'bearer':
      return { Authorization: `Bearer ${secret}` };
    case 'client-id':
      return { Authorization: `Client-ID ${secret}`, 'Accept-Version': 'v1' };
    case 'bare':
      return { Authorization: secret };
    case 'token':
      return { Authorization: `Token ${secret}` };
    case 'x-api-key':
      return { 'X-Api-Key': secret, 'X-Api-Resource-Id': resolveResourceId(preset, params) };
  }
}

function readParamText(field: ParamField, value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new ProviderValidationError(`${field.name} must be a string`, field.name);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isFieldRequired(field: ParamField, resolved: Readonly<Record<string, unknown>>): boolean {
  if (field.required) return true;
  const condition = field.requiredWhen;
  return condition !== undefined && resolved[condition.field] === condition.equals;
}

function checkFieldValue(field: ParamField, text: string): void {
  if (field.kind === 'choice' && !field.choices?.includes(text)) {
    throw new ProviderValidationError(
      `${field.name} must be one of: ${(field.choices ?? []).join(', ')}`,
      field.name,
    );
  }
  if (field.pattern !== undefined && !new RegExp(field.pattern).test(text)) {
    throw new ProviderValidationError(`${field.name} has an unsupported format`, field.name);
  }
}

function normalizeField(
  field: ParamField,
  value: unknown,
  resolved: Readonly<Record<string, unknown>>,
): string | undefined {
  const text = readParamText(field, value);
  if (text === undefined) {
    if (field.default !== undefined) return field.default;
    if (isFieldRequired(field, resolved)) {
      throw new ProviderValidationError(`${field.name} is required`, field.name);
    }
    return undefined;
  }
  checkFieldValue(field, text);
  return text;
}

/**
 * Validate an administrator's parameter object against the preset's declared fields.
 *
 * Fields the preset does not declare are dropped, absent ones take their default, and a
 * `requiredWhen` field is judged against the already-resolved value of the field it names
 * (so it must be declared after that field).
 *
 * @throws ProviderValidationError (with the offending `field`) on the first problem.
 */
export function normalizePresetParams(
  preset: ProviderPreset,
  raw: unknown,
): Record<string, unknown> {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    throw new ProviderValidationError('params must be an object', 'params');
  }
  const input = (raw ?? {}) as Readonly<Record<string, unknown>>;
  const resolved: Record<string, unknown> = {};
  for (const field of preset.params) {
    const value = normalizeField(field, input[field.name], resolved);
    if (value !== undefined) resolved[field.name] = value;
  }
  return resolved;
}
