/**
 * Request limits of the six capabilities (spec §5.5).
 *
 * `limitsFor` produces the `limits` block of `GET /api/v1/capabilities`, the one source of
 * every form enumeration. The constants below are also what the adapters validate against,
 * so a form option and an accepted value cannot drift apart. With several upstreams the
 * answer is the union over the ready ones; the gateway then narrows per request with
 * `adapter.supports`.
 */

import { getMediaTtsMaxChars } from '@/lib/env';
import { AUDIO_TYPE_KEYS } from './adapters/freesound-filters';
import { instanceVideoModels, VIDEO_MODEL_SPECS } from './adapters/ark-video-specs';
import type { VideoModelSpec } from './adapters/ark-video-specs';
import {
  DEFAULT_TTS_RESOURCE_ID,
  DEFAULT_VOICE_BY_GENERATION,
  generationForResource,
  voicesForResource,
} from './adapters/volcano-tts-voices';
import type { TtsVoice } from './adapters/volcano-tts-voices';
import type { CapabilityId } from './types';

/* ---- ai_image ---- */

export const IMAGE_SIZES = [
  '1024x1024',
  '2048x2048',
  '1280x720',
  '720x1280',
  '1024x576',
  '576x1024',
] as const;
export const DEFAULT_IMAGE_SIZE = '2048x2048';
export const DEFAULT_IMAGE_MODEL = 'doubao-seedream-5-0-260128';
export const IMAGE_MAX_COUNT = 4;
export const IMAGE_MAX_REFERENCE_IMAGES = 1;
export const IMAGE_WATERMARK_DEFAULT = true;
/** Seedream and Seedance both cap the prompt at 2000 characters. */
export const PROMPT_MAX_CHARS = 2000;
/** A model id as the ARK console prints it. */
export const MODEL_ID_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$';

/* ---- ai_video ---- */

export const VIDEO_DURATION = { min: 4, max: 12, default: 5 } as const;
export const VIDEO_ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const;
export const VIDEO_RESOLUTIONS = ['480p', '720p', '1080p'] as const;
export const VIDEO_MODES = ['description', 'keyframe', 'reference'] as const;
/** At most this many reference images may be sent in any one video request. */
export const VIDEO_MAX_IMAGES = 8;

/* ---- tts ---- */

/** The range a speed ratio is clamped to (the upstream accepts a wider one, but it distorts). */
export const SPEECH_SPEED = { min: 0.5, max: 2, default: 1 } as const;
export const SPEECH_FORMATS = ['mp3'] as const;

/* ---- search ---- */

export const IMAGE_SEARCH_PAGE_SIZE = { max: 30, default: 20 } as const;
export const VIDEO_SEARCH_PAGE_SIZE = { max: 80, default: 20 } as const;
export const AUDIO_SEARCH_PAGE_SIZE = { max: 150, default: 20 } as const;
export const SEARCH_QUERY_MAX_CHARS = 200;
export const SEARCH_MAX_PAGE = 10_000;

export const IMAGE_SEARCH_ORIENTATIONS = ['landscape', 'portrait', 'squarish'] as const;
export const IMAGE_SEARCH_COLORS = [
  'black_and_white',
  'black',
  'white',
  'yellow',
  'orange',
  'red',
  'purple',
  'magenta',
  'green',
  'teal',
  'blue',
] as const;
export const IMAGE_SEARCH_ORDERS = ['relevant', 'latest'] as const;
export const VIDEO_SEARCH_ORIENTATIONS = ['landscape', 'portrait', 'mixed'] as const;

/** The `sort` values Freesound documents. */
export const AUDIO_SORTS = [
  'score',
  'downloads_desc',
  'rating_desc',
  'created_desc',
  'created_asc',
  'duration_asc',
  'duration_desc',
] as const;
/** The reference implementation sent these two bare; Freesound only knows the `_desc` forms. */
export const AUDIO_SORT_ALIASES: Readonly<Record<string, string>> = {
  downloads: 'downloads_desc',
  rating: 'rating_desc',
};
export const AUDIO_DURATION_SECONDS = { min: 0, max: 3600 } as const;

/* ---- limitsFor ---- */

/** One ready upstream instance, as the catalog hands it over. */
export interface ReadyProvider {
  preset: string;
  params: Readonly<Record<string, unknown>>;
}

function readString(params: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = params[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

function imageLimits(providers: readonly ReadyProvider[]): Record<string, unknown> {
  return {
    sizes: [...IMAGE_SIZES],
    defaultSize: DEFAULT_IMAGE_SIZE,
    maxCount: IMAGE_MAX_COUNT,
    promptMaxChars: PROMPT_MAX_CHARS,
    maxReferenceImages: IMAGE_MAX_REFERENCE_IMAGES,
    watermarkDefault: IMAGE_WATERMARK_DEFAULT,
    models: unique(
      providers.map((entry) => readString(entry.params, 'defaultModel') ?? DEFAULT_IMAGE_MODEL),
    ),
  };
}

function videoLimits(providers: readonly ReadyProvider[]): Record<string, unknown> {
  const models = new Map<string, VideoModelSpec>();
  for (const spec of VIDEO_MODEL_SPECS) models.set(spec.id, spec);
  for (const provider of providers) {
    for (const spec of instanceVideoModels(provider.params)) {
      if (!models.has(spec.id)) models.set(spec.id, spec);
    }
  }
  return {
    models: [...models.values()],
    duration: { ...VIDEO_DURATION },
    aspectRatios: [...VIDEO_ASPECT_RATIOS],
    promptMaxChars: PROMPT_MAX_CHARS,
  };
}

function resourceIdOf(provider: ReadyProvider): string {
  return readString(provider.params, 'resourceId') ?? DEFAULT_TTS_RESOURCE_ID;
}

function speechLimits(providers: readonly ReadyProvider[]): Record<string, unknown> {
  const voices = new Map<string, TtsVoice>();
  for (const provider of providers) {
    for (const voice of voicesForResource(resourceIdOf(provider))) {
      if (!voices.has(voice.id)) voices.set(voice.id, voice);
    }
  }
  const first = providers[0];
  const defaultVoice = first
    ? (readString(first.params, 'defaultVoice') ??
      DEFAULT_VOICE_BY_GENERATION[generationForResource(resourceIdOf(first))])
    : null;
  return {
    voices: [...voices.values()],
    defaultVoice,
    maxChars: getMediaTtsMaxChars(),
    speed: { ...SPEECH_SPEED },
    formats: [...SPEECH_FORMATS],
  };
}

/**
 * The `limits` of one capability, as the union over its ready upstream instances.
 *
 * @param capabilityId which capability's form enumerations to produce
 * @param readyProviders the instances that can serve traffic right now (preset + params)
 */
export function limitsFor(
  capabilityId: CapabilityId,
  readyProviders: readonly ReadyProvider[],
): Record<string, unknown> {
  switch (capabilityId) {
    case 'ai_image':
      return imageLimits(readyProviders);
    case 'ai_video':
      return videoLimits(readyProviders);
    case 'tts':
      return speechLimits(readyProviders);
    case 'image_search':
      return {
        perPage: { ...IMAGE_SEARCH_PAGE_SIZE },
        orientations: [...IMAGE_SEARCH_ORIENTATIONS],
        colors: [...IMAGE_SEARCH_COLORS],
        orderBy: [...IMAGE_SEARCH_ORDERS],
      };
    case 'video_search':
      return {
        perPage: { ...VIDEO_SEARCH_PAGE_SIZE },
        orientations: [...VIDEO_SEARCH_ORIENTATIONS],
      };
    case 'audio_search':
      return {
        perPage: { ...AUDIO_SEARCH_PAGE_SIZE },
        audioTypes: [...AUDIO_TYPE_KEYS],
        sorts: [...AUDIO_SORTS],
        duration: {
          minSeconds: AUDIO_DURATION_SECONDS.min,
          maxSeconds: AUDIO_DURATION_SECONDS.max,
        },
      };
  }
}
