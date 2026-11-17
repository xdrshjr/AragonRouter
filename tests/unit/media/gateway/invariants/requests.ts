import { POST as postSpeech } from '@/app/api/v1/media/audio/speech/route';
import { POST as postImages } from '@/app/api/v1/media/images/generations/route';
import { POST as postIngest } from '@/app/api/v1/media/ingest/route';
import { POST as searchImages } from '@/app/api/v1/media/search/images/route';
import { POST as searchSounds } from '@/app/api/v1/media/search/sounds/route';
import { POST as searchVideos } from '@/app/api/v1/media/search/videos/route';
import { POST as postVideos } from '@/app/api/v1/media/videos/generations/route';
import type { CapabilityId } from '@/lib/media/types';
import type { CapabilityKey } from './verdicts';

/**
 * What the matrix asks of the gateway: the real route handler of each capability, a request
 * body that succeeds, and one extra field that no configured upstream can serve.
 */

export const CAPABILITY_ID: Readonly<Record<CapabilityKey, CapabilityId>> = {
  image: 'ai_image',
  batch: 'ai_image',
  speech: 'tts',
  stream: 'tts',
  video: 'ai_video',
  search_images: 'image_search',
  search_videos: 'video_search',
  search_sounds: 'audio_search',
  ingest: 'image_search',
};

export const PRESET: Readonly<Record<CapabilityId, string>> = {
  ai_image: 'ark-seedream',
  ai_video: 'ark-seedance',
  tts: 'volcano-tts',
  image_search: 'unsplash',
  video_search: 'pexels',
  audio_search: 'freesound',
};

type Handler = (request: Request) => Promise<Response>;

export const ROUTE: Readonly<Record<CapabilityKey, { path: string; handler: Handler }>> = {
  image: { path: '/api/v1/media/images/generations', handler: postImages },
  batch: { path: '/api/v1/media/images/generations', handler: postImages },
  speech: { path: '/api/v1/media/audio/speech', handler: postSpeech },
  stream: { path: '/api/v1/media/audio/speech', handler: postSpeech },
  video: { path: '/api/v1/media/videos/generations', handler: postVideos },
  search_images: { path: '/api/v1/media/search/images', handler: searchImages },
  search_videos: { path: '/api/v1/media/search/videos', handler: searchVideos },
  search_sounds: { path: '/api/v1/media/search/sounds', handler: searchSounds },
  ingest: { path: '/api/v1/media/ingest', handler: postIngest },
};

const APPLE = 'a red apple on a white table';

const BODY: Readonly<Record<CapabilityKey, Record<string, unknown>>> = {
  image: { prompt: APPLE },
  batch: { prompt: APPLE, count: 3 },
  speech: { text: 'hello world', response: 'url' },
  stream: { text: 'hello world', response: 'stream' },
  video: { prompt: 'a calm lake at sunrise' },
  search_images: { query: 'cats' },
  search_videos: { query: 'rain' },
  search_sounds: { query: 'rain' },
  ingest: {},
};

/**
 * One field no upstream can serve, so a request that nothing configured can plan: a model the
 * instances do not offer (W3-5 e), a voice of another generation, a camera lock no model has.
 */
const UNPLANNABLE: Readonly<Record<CapabilityKey, Record<string, unknown>>> = {
  image: { model: 'doubao-seedream-not-configured' },
  batch: { model: 'doubao-seedream-not-configured' },
  speech: { voice: 'zh_male_shaonianzixin_moon_bigtts' },
  stream: { voice: 'zh_male_shaonianzixin_moon_bigtts' },
  video: { cameraFixed: true },
  search_images: { orientation: 'sideways' },
  search_videos: { orientation: 'sideways' },
  search_sounds: { sort: 'bogus' },
  ingest: { sourceUrl: 'http://not-a-media-host.example/x.png' },
};

export interface RequestPlan {
  capability: CapabilityKey;
  isUnplannable: boolean;
  /** The URL an ingest saves (it differs by egress: a node needs the stub's port). */
  sourceUrl: string;
  headers: Record<string, string>;
  signal: AbortSignal;
}

export function buildRequest(plan: RequestPlan): Request {
  const { capability } = plan;
  const base =
    capability === 'ingest' ? { sourceUrl: plan.sourceUrl } : { ...BODY[capability] };
  const body = plan.isUnplannable ? { ...base, ...UNPLANNABLE[capability] } : base;
  return new Request(`http://gateway.test${ROUTE[capability].path}`, {
    method: 'POST',
    headers: { ...plan.headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: plan.signal,
  });
}
