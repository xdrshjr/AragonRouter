/**
 * The Seedance model profile table (spec §4.2.1, copied from `ark_video_profiles.py`).
 *
 * One constant array feeds three consumers - the adapter's validation, `limitsFor().models`
 * and the console's model dropdown - so the three can never disagree (AC-3). The module is a
 * leaf: it imports nothing but types and the error class, so `presets.ts` and `limits.ts`
 * can both depend on it without a cycle.
 */

import { ProviderValidationError } from '../errors';
import type { VideoMode, VideoResolution } from './types';

export type CustomVideoProfile = 'text_only' | 'first_frame' | 'seedance_2';
export type VideoProfileName = CustomVideoProfile | 'seedance_2_fast' | 'seedance_2_mini';

/** What one video model can do; the public shape of a `limits.models[]` entry. */
export interface VideoModelSpec {
  id: string;
  label: string;
  profile: VideoProfileName;
  modes: readonly VideoMode[];
  resolutions: readonly VideoResolution[];
  maxRefImages: number;
  supportsLastFrame: boolean;
  supportsCameraFixed: boolean;
}

export const DEFAULT_VIDEO_MODEL = 'doubao-seedance-2-0-260128';

const ALL_VIDEO_MODES: readonly VideoMode[] = ['description', 'keyframe', 'reference'];

export const VIDEO_MODEL_SPECS: readonly VideoModelSpec[] = [
  {
    id: DEFAULT_VIDEO_MODEL,
    label: 'Seedance 2.0',
    profile: 'seedance_2',
    modes: ALL_VIDEO_MODES,
    resolutions: ['480p', '720p', '1080p'],
    maxRefImages: 4,
    supportsLastFrame: true,
    supportsCameraFixed: false,
  },
  {
    id: 'doubao-seedance-2-0-fast-260128',
    label: 'Seedance 2.0 Fast',
    profile: 'seedance_2_fast',
    modes: ALL_VIDEO_MODES,
    resolutions: ['480p', '720p'],
    maxRefImages: 4,
    supportsLastFrame: true,
    supportsCameraFixed: false,
  },
  {
    id: 'doubao-seedance-2-0-mini-260615',
    label: 'Seedance 2.0 Mini',
    profile: 'seedance_2_mini',
    modes: ALL_VIDEO_MODES,
    resolutions: ['480p', '720p'],
    maxRefImages: 4,
    supportsLastFrame: true,
    supportsCameraFixed: false,
  },
];

export const VIDEO_MODEL_IDS: readonly string[] = VIDEO_MODEL_SPECS.map((spec) => spec.id);

export const CUSTOM_VIDEO_PROFILES: readonly CustomVideoProfile[] = [
  'text_only',
  'first_frame',
  'seedance_2',
];

/** The sentinel value of `defaultModel` that switches the instance to its own custom id. */
export const CUSTOM_MODEL_CHOICE = 'custom';

/**
 * A custom model is a safe identifier that starts with a Seedance prefix or `ep-` (an
 * inference endpoint), with at least one character after the prefix and 128 in total.
 */
export const CUSTOM_MODEL_PATTERN_SOURCE =
  '^(?=.{1,128}$)(?:doubao-seedance-|ep-)[A-Za-z0-9._-]+$';

const CUSTOM_MODEL_PATTERN = new RegExp(CUSTOM_MODEL_PATTERN_SOURCE);

/** Whether `value` (after trimming) is an acceptable custom video model id. */
export function isValidCustomModel(value: unknown): value is string {
  return typeof value === 'string' && CUSTOM_MODEL_PATTERN.test(value.trim());
}

/**
 * Validate and normalise a custom model id.
 *
 * @throws ProviderValidationError (`field: 'customModel'`) when it is not a safe identifier.
 */
export function validateCustomModel(value: unknown): string {
  if (!isValidCustomModel(value)) {
    throw new ProviderValidationError(
      'customModel must start with "doubao-seedance-" or "ep-" and use only letters, ' +
        'digits, ".", "_" and "-" (at most 128 characters)',
      'customModel',
    );
  }
  return value.trim();
}

/**
 * The conservative capabilities of a custom model, decided only by the profile the
 * administrator picked (an unknown model must not be assumed to do more).
 *
 * @throws ProviderValidationError when the id or the profile is not acceptable.
 */
export function customModelSpec(modelId: string, profile: string): VideoModelSpec {
  const id = validateCustomModel(modelId);
  if (!(CUSTOM_VIDEO_PROFILES as readonly string[]).includes(profile)) {
    throw new ProviderValidationError(
      `customProfile must be one of ${CUSTOM_VIDEO_PROFILES.join(', ')}`,
      'customProfile',
    );
  }
  const customProfile = profile as CustomVideoProfile;
  const modes: VideoMode[] = ['description'];
  if (customProfile !== 'text_only') modes.push('keyframe');
  if (customProfile === 'seedance_2') modes.push('reference');
  return {
    id,
    label: id,
    profile: customProfile,
    modes,
    resolutions: ['720p'],
    maxRefImages: customProfile === 'seedance_2' ? 4 : 0,
    supportsLastFrame: customProfile === 'seedance_2',
    supportsCameraFixed: false,
  };
}

function readCustomSpec(params: Readonly<Record<string, unknown>>): VideoModelSpec | null {
  if (params.defaultModel !== CUSTOM_MODEL_CHOICE) return null;
  const profile = typeof params.customProfile === 'string' ? params.customProfile : 'text_only';
  if (!isValidCustomModel(params.customModel)) return null;
  if (!(CUSTOM_VIDEO_PROFILES as readonly string[]).includes(profile)) return null;
  return customModelSpec(params.customModel, profile);
}

/**
 * Every model one upstream instance can serve: the built-in table plus its own custom
 * entry. A broken custom entry (it cannot exist after `normalizePresetParams`, only in a
 * hand-edited row) is left out instead of breaking the whole capability.
 */
export function instanceVideoModels(
  params: Readonly<Record<string, unknown>>,
): VideoModelSpec[] {
  const custom = readCustomSpec(params);
  return custom ? [...VIDEO_MODEL_SPECS, custom] : [...VIDEO_MODEL_SPECS];
}

/** The model a request without a `model` field runs on for this instance. */
export function resolveDefaultVideoModelId(params: Readonly<Record<string, unknown>>): string {
  const custom = readCustomSpec(params);
  if (custom) return custom.id;
  const configured = params.defaultModel;
  if (typeof configured === 'string' && VIDEO_MODEL_IDS.includes(configured)) return configured;
  return DEFAULT_VIDEO_MODEL;
}

/** Look a model up among the ones this instance serves. */
export function findVideoModelSpec(
  params: Readonly<Record<string, unknown>>,
  modelId: string,
): VideoModelSpec | undefined {
  return instanceVideoModels(params).find((spec) => spec.id === modelId);
}
