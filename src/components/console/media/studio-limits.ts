/**
 * Typed readers of `CapabilityClientDto.limits` (spec 5.5).
 *
 * `limits` is the only source of every form enumeration - sizes, models, voices, filters - so
 * the Studio never hard-codes one and a new upstream value appears in the form without a
 * release. The payload is `Record<string, unknown>` on the wire, and a server that is older or
 * newer than this console may leave a field out, so each reader turns what it finds into a
 * complete view with the safest default instead of throwing.
 */

import type { CapabilityClientDto } from '@/components/console/capability-types';

/** What the image form may offer. */
export interface ImageLimits {
  sizes: string[];
  defaultSize: string | null;
  maxCount: number;
  promptMaxChars: number;
  maxReferenceImages: number;
  watermarkDefault: boolean;
  models: string[];
}

export type VideoMode = 'description' | 'keyframe' | 'reference';

/** One row of the video model/profile table (`limits.models[]`). */
export interface VideoModelView {
  id: string;
  label: string;
  modes: VideoMode[];
  resolutions: string[];
  maxRefImages: number;
  supportsLastFrame: boolean;
  supportsCameraFixed: boolean;
}

export interface VideoLimits {
  models: VideoModelView[];
  durationMin: number;
  durationMax: number;
  durationDefault: number;
  aspectRatios: string[];
  promptMaxChars: number;
}

/** One voice of `limits.voices`; the label and category are the upstream's own display text. */
export interface VoiceView {
  id: string;
  label: string;
  category: string;
  language: string;
}

export interface SpeechLimits {
  voices: VoiceView[];
  defaultVoice: string | null;
  maxChars: number;
  speedMin: number;
  speedMax: number;
  speedDefault: number;
}

export interface SearchLimits {
  perPageDefault: number;
  perPageMax: number;
  orientations: string[];
  colors: string[];
  orderBy: string[];
  audioTypes: string[];
  sorts: string[];
  durationMinSeconds: number;
  durationMaxSeconds: number;
}

/** The modes a video request may name, in the order the form lists them. */
export const VIDEO_MODES: readonly VideoMode[] = ['description', 'keyframe', 'reference'];

const DEFAULT_PROMPT_MAX_CHARS = 2000;
const DEFAULT_TTS_MAX_CHARS = 1000;

type Limits = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readPositiveInt(value: unknown, fallback: number): number {
  const number = readNumber(value, fallback);
  return number >= 1 ? Math.trunc(number) : fallback;
}

function readRange(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** The image form's enumerations. */
export function readImageLimits(limits: Limits): ImageLimits {
  const sizes = readTextList(limits.sizes);
  const declared = readText(limits.defaultSize);
  return {
    sizes,
    defaultSize: declared !== null && sizes.includes(declared) ? declared : (sizes[0] ?? null),
    maxCount: readPositiveInt(limits.maxCount, 4),
    promptMaxChars: readPositiveInt(limits.promptMaxChars, DEFAULT_PROMPT_MAX_CHARS),
    maxReferenceImages: Math.max(0, Math.trunc(readNumber(limits.maxReferenceImages, 1))),
    watermarkDefault: limits.watermarkDefault !== false,
    models: readTextList(limits.models),
  };
}

function readVideoModel(raw: unknown): VideoModelView | null {
  if (!isRecord(raw)) return null;
  const id = readText(raw.id);
  if (id === null) return null;
  const modes = readTextList(raw.modes).filter((mode): mode is VideoMode =>
    (VIDEO_MODES as readonly string[]).includes(mode),
  );
  return {
    id,
    label: readText(raw.label) ?? id,
    modes,
    resolutions: readTextList(raw.resolutions),
    maxRefImages: Math.max(0, Math.trunc(readNumber(raw.maxRefImages, 0))),
    supportsLastFrame: raw.supportsLastFrame === true,
    supportsCameraFixed: raw.supportsCameraFixed === true,
  };
}

/** The video form's enumerations, including the model/profile table. */
export function readVideoLimits(limits: Limits): VideoLimits {
  const rawModels = Array.isArray(limits.models) ? limits.models : [];
  const duration = readRange(limits.duration);
  const durationMin = readPositiveInt(duration.min, 4);
  const durationMax = Math.max(durationMin, readPositiveInt(duration.max, 12));
  return {
    models: rawModels.flatMap((raw) => {
      const model = readVideoModel(raw);
      return model === null ? [] : [model];
    }),
    durationMin,
    durationMax,
    durationDefault: Math.min(
      durationMax,
      Math.max(durationMin, readPositiveInt(duration.default, durationMin)),
    ),
    aspectRatios: readTextList(limits.aspectRatios),
    promptMaxChars: readPositiveInt(limits.promptMaxChars, DEFAULT_PROMPT_MAX_CHARS),
  };
}

function readVoice(raw: unknown): VoiceView | null {
  if (!isRecord(raw)) return null;
  const id = readText(raw.id);
  if (id === null) return null;
  return {
    id,
    label: readText(raw.label) ?? id,
    category: readText(raw.category) ?? '',
    language: readText(raw.language) ?? '',
  };
}

/** The voice form's enumerations. */
export function readSpeechLimits(limits: Limits): SpeechLimits {
  const rawVoices = Array.isArray(limits.voices) ? limits.voices : [];
  const speed = readRange(limits.speed);
  const speedMin = readNumber(speed.min, 0.5);
  const speedMax = Math.max(speedMin, readNumber(speed.max, 2));
  const voices = rawVoices.flatMap((raw) => {
    const voice = readVoice(raw);
    return voice === null ? [] : [voice];
  });
  const declared = readText(limits.defaultVoice);
  return {
    voices,
    defaultVoice: declared ?? voices[0]?.id ?? null,
    maxChars: readPositiveInt(limits.maxChars, DEFAULT_TTS_MAX_CHARS),
    speedMin,
    speedMax,
    speedDefault: Math.min(speedMax, Math.max(speedMin, readNumber(speed.default, 1))),
  };
}

/** The filter chips every search kind may show; a kind reads only the ones it declares. */
export function readSearchLimits(limits: Limits): SearchLimits {
  const perPage = readRange(limits.perPage);
  const duration = readRange(limits.duration);
  return {
    perPageDefault: readPositiveInt(perPage.default, 20),
    perPageMax: readPositiveInt(perPage.max, 30),
    orientations: readTextList(limits.orientations),
    colors: readTextList(limits.colors),
    orderBy: readTextList(limits.orderBy),
    audioTypes: readTextList(limits.audioTypes),
    sorts: readTextList(limits.sorts),
    durationMinSeconds: Math.max(0, readNumber(duration.minSeconds, 0)),
    durationMaxSeconds: Math.max(0, readNumber(duration.maxSeconds, 3600)),
  };
}

/** The capability's `limits` as a record, so a reader always has something to read. */
export function limitsOf(capability: CapabilityClientDto | undefined): Limits {
  return capability === undefined ? {} : capability.limits;
}
