/**
 * The adapter registry (spec §5.6): preset id -> adapter, one typed accessor per capability.
 *
 * Every preset in `presets.ts` must have exactly one adapter here (AC-2 cross-checks the two
 * lists). Adding a vendor is one row in each file plus the adapter module itself. The
 * accessors throw a plain `Error` for an unknown id: callers hold an id that already
 * passed validation, so a miss is a wiring bug and should be loud.
 */

import { arkImageAdapter } from './ark-image';
import { arkVideoAdapter } from './ark-video';
import { freesoundAdapter } from './freesound';
import { pexelsAdapter } from './pexels';
import type {
  AudioSearchItem,
  CapabilityAdapter,
  ImageGenerationInput,
  ImageGenerationOutput,
  ImageSearchInput,
  ImageSearchItem,
  AudioSearchInput,
  SearchPage,
  SpeechInput,
  SpeechOutput,
  VideoGenerationInput,
  VideoSearchInput,
  VideoSearchItem,
  VideoSubmission,
} from './types';
import { unsplashAdapter } from './unsplash';
import { volcanoTtsAdapter } from './volcano-tts';

type ImageAdapter = CapabilityAdapter<ImageGenerationInput, ImageGenerationOutput>;
type VideoAdapter = CapabilityAdapter<VideoGenerationInput, VideoSubmission>;
type SpeechAdapter = CapabilityAdapter<SpeechInput, SpeechOutput>;
type ImageSearchAdapter = CapabilityAdapter<ImageSearchInput, SearchPage<ImageSearchItem>>;
type VideoSearchAdapter = CapabilityAdapter<VideoSearchInput, SearchPage<VideoSearchItem>>;
type AudioSearchAdapter = CapabilityAdapter<AudioSearchInput, SearchPage<AudioSearchItem>>;

function indexByPreset<T extends { presetId: string }>(adapters: readonly T[]): Map<string, T> {
  return new Map(adapters.map((adapter) => [adapter.presetId, adapter]));
}

const IMAGE_ADAPTERS = indexByPreset<ImageAdapter>([arkImageAdapter]);
const VIDEO_ADAPTERS = indexByPreset<VideoAdapter>([arkVideoAdapter]);
const SPEECH_ADAPTERS = indexByPreset<SpeechAdapter>([volcanoTtsAdapter]);
const IMAGE_SEARCH_ADAPTERS = indexByPreset<ImageSearchAdapter>([unsplashAdapter]);
const VIDEO_SEARCH_ADAPTERS = indexByPreset<VideoSearchAdapter>([pexelsAdapter]);
const AUDIO_SEARCH_ADAPTERS = indexByPreset<AudioSearchAdapter>([freesoundAdapter]);

function requireAdapter<T>(index: ReadonlyMap<string, T>, kind: string, presetId: string): T {
  const adapter = index.get(presetId);
  if (adapter === undefined) throw new Error(`no ${kind} adapter is registered for "${presetId}"`);
  return adapter;
}

export function getImageAdapter(presetId: string): ImageAdapter {
  return requireAdapter(IMAGE_ADAPTERS, 'image', presetId);
}

export function getVideoAdapter(presetId: string): VideoAdapter {
  return requireAdapter(VIDEO_ADAPTERS, 'video', presetId);
}

export function getSpeechAdapter(presetId: string): SpeechAdapter {
  return requireAdapter(SPEECH_ADAPTERS, 'speech', presetId);
}

export function getImageSearchAdapter(presetId: string): ImageSearchAdapter {
  return requireAdapter(IMAGE_SEARCH_ADAPTERS, 'image search', presetId);
}

export function getVideoSearchAdapter(presetId: string): VideoSearchAdapter {
  return requireAdapter(VIDEO_SEARCH_ADAPTERS, 'video search', presetId);
}

export function getAudioSearchAdapter(presetId: string): AudioSearchAdapter {
  return requireAdapter(AUDIO_SEARCH_ADAPTERS, 'audio search', presetId);
}

/** Every preset id that has an adapter, for the preset <-> adapter cross-check. */
export function listAdapterPresetIds(): string[] {
  return [
    ...IMAGE_ADAPTERS.keys(),
    ...VIDEO_ADAPTERS.keys(),
    ...SPEECH_ADAPTERS.keys(),
    ...IMAGE_SEARCH_ADAPTERS.keys(),
    ...VIDEO_SEARCH_ADAPTERS.keys(),
    ...AUDIO_SEARCH_ADAPTERS.keys(),
  ];
}
