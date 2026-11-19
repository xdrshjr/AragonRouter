import type { CapabilityId } from '@/components/console/capability-types';
import type { DocExample, DocField, DocOperation } from './types';

/** Public fixed fixture; it contains no instance configuration or real resource ids. */
export const ASSET_FIXTURE = {
  id: 'asset-example', kind: 'image', mime: 'image/png', bytes: 1024,
  width: 2048, height: 2048, durationMs: null,
  url: '/api/v1/media/assets/asset-example', title: null, origin: 'generated',
  createdAt: 1800000000000, expiresAt: null, attribution: null,
} as const;

export const JOB_FIXTURE = {
  id: 'job-example', capability: 'ai_video', status: 'queued', phase: 'queued',
  model: 'public-video-model', params: { prompt: 'A calm lake at sunrise', promptChars: 22,
    duration: 5, resolution: '720p', aspectRatio: '16:9', mode: 'description' },
  error: null, asset: null, createdAt: 1800000000000, updatedAt: 1800000000000,
  finishedAt: null, deadlineAt: 1800007200000,
} as const;

/** Construct only fixed documented media operations; this never performs a request. */
export function makeMediaOperation(options: {
  id: string; path: string; body?: Readonly<Record<string, unknown>>;
  fields: readonly DocField[]; response: Readonly<Record<string, unknown>>;
  capabilityId?: CapabilityId; status?: number; method?: 'GET' | 'POST';
}): DocOperation {
  const method = options.method ?? 'POST';
  const status = options.status ?? 200;
  const example: DocExample = {
    id: `${options.id}-json`, titleKey: 'docs.example.json', method, path: options.path,
    ...(options.body ? { body: options.body } : {}), responseKind: 'json',
    workflowKind: 'request', successStatuses: [status],
    responseContentTypes: ['application/json'], responseExample: options.response,
    noteKeys: ['docs.example.note'],
  };
  return {
    id: options.id, method, path: options.path, auth: 'key-or-session',
    ...(options.capabilityId ? { capabilityId: options.capabilityId } : {}),
    fields: options.fields, successStatuses: [status], examples: [example],
    responseType: 'application/json', sourcePath: `src/app${options.path}/route.ts`,
  };
}

const IMAGE = makeMediaOperation({
  id: 'image-generation', path: '/api/v1/media/images/generations', capabilityId: 'ai_image',
  body: { prompt: 'A red apple on a white table', count: 1 },
  fields: [
    { name: 'prompt', type: 'string', required: true, descriptionKey: 'docs.field.prompt' },
    { name: 'count', type: 'integer', required: false, descriptionKey: 'docs.field.count',
      defaultValue: '1' },
    { name: 'size', type: 'string', required: false, descriptionKey: 'docs.field.size',
      discoveryPath: 'ai_image.limits.sizes' },
    { name: 'model', type: 'string', required: false, descriptionKey: 'docs.field.model',
      discoveryPath: 'ai_image.limits.models' },
    { name: 'watermark', type: 'boolean', required: false,
      descriptionKey: 'docs.field.watermark', defaultValue: 'true' },
    { name: 'referenceImage', type: 'string', required: false,
      descriptionKey: 'docs.field.referenceImage' },
  ],
  response: { data: { assets: [ASSET_FIXTURE], failed: 0, model: 'public-image-model',
    latencyMs: 1000 } },
});

const VIDEO = makeMediaOperation({
  id: 'video-generation', path: '/api/v1/media/videos/generations', capabilityId: 'ai_video',
  status: 202,
  body: { prompt: 'A calm lake at sunrise', duration: 5, aspectRatio: '16:9',
    resolution: '720p' },
  fields: [
    { name: 'prompt', type: 'string', required: true, descriptionKey: 'docs.field.prompt' },
    { name: 'model', type: 'string', required: false, descriptionKey: 'docs.field.model',
      discoveryPath: 'ai_video.limits.models[].id' },
    { name: 'mode', type: 'string', required: false, descriptionKey: 'docs.field.mode',
      defaultValue: 'description' },
    { name: 'duration', type: 'integer', required: false, descriptionKey: 'docs.field.duration',
      defaultValue: '5' },
    { name: 'aspectRatio', type: 'string', required: false,
      descriptionKey: 'docs.field.aspectRatio', defaultValue: '16:9' },
    { name: 'resolution', type: 'string', required: false,
      descriptionKey: 'docs.field.resolution', defaultValue: '720p' },
    { name: 'watermark', type: 'boolean', required: false,
      descriptionKey: 'docs.field.watermark', defaultValue: 'false' },
    { name: 'cameraFixed', type: 'boolean', required: false,
      descriptionKey: 'docs.field.cameraFixed', defaultValue: 'false' },
    { name: 'firstFrameUrl', type: 'string', required: false,
      descriptionKey: 'docs.field.firstFrame' },
    { name: 'lastFrameUrl', type: 'string', required: false,
      descriptionKey: 'docs.field.lastFrame' },
    { name: 'referenceImageUrls', type: 'string[]', required: false,
      descriptionKey: 'docs.field.references' },
  ], response: { data: { job: JOB_FIXTURE } },
});

const SPEECH = makeMediaOperation({
  id: 'speech', path: '/api/v1/media/audio/speech', capabilityId: 'tts',
  body: { text: 'Hello, world', response: 'url' },
  fields: [
    { name: 'text', type: 'string', required: true, descriptionKey: 'docs.field.text',
      discoveryPath: 'tts.limits.maxChars' },
    { name: 'voice', type: 'string', required: false, descriptionKey: 'docs.field.voice',
      discoveryPath: 'tts.limits.voices[].id' },
    { name: 'speed', type: 'number', required: false, descriptionKey: 'docs.field.speed',
      defaultValue: '1' },
    { name: 'response', type: 'string', required: false, descriptionKey: 'docs.field.response',
      defaultValue: 'url' },
  ],
  response: { data: { asset: { ...ASSET_FIXTURE, kind: 'audio', mime: 'audio/mpeg',
    width: null, height: null, durationMs: 1500 }, voice: 'discovered-voice', durationMs: 1500 } },
});

function makeSearch(kind: 'images' | 'videos' | 'sounds'): DocOperation {
  const capabilityId = { images: 'image_search', videos: 'video_search',
    sounds: 'audio_search' } as const;
  const common = { id: 'search-example',
    author: { name: 'Example author', url: 'https://example.com/author' },
    pageUrl: 'https://example.com/item', downloadUrl: 'https://example.com/file' };
  const items = {
    images: { ...common, description: 'Ocean', width: 2048, height: 1365, color: '#005577',
      thumbUrl: 'https://example.com/thumb', previewUrl: 'https://example.com/preview',
      downloadLocation: 'https://api.unsplash.com/photos/example/download' },
    videos: { ...common, width: 1920, height: 1080, durationMs: 12000,
      thumbUrl: 'https://example.com/thumb', previewUrl: 'https://example.com/preview.mp4' },
    sounds: { ...common, name: 'Ocean waves', description: 'Waves', durationMs: 5000,
      tags: ['ocean'], license: 'CC0', previewUrl: 'https://example.com/preview.mp3',
      waveformUrl: 'https://example.com/waveform', sizeBytes: 80000, channels: 2,
      sampleRate: 44100 },
  };
  const extraNames = { images: ['orientation', 'color', 'orderBy'],
    videos: ['orientation'],
    sounds: ['audioType', 'sort', 'minDurationSeconds', 'maxDurationSeconds'] };
  return makeMediaOperation({
    id: `${kind}-search`, path: `/api/v1/media/search/${kind}`,
    capabilityId: capabilityId[kind], body: { query: 'ocean', perPage: 3 },
    fields: [
      { name: 'query', type: 'string', required: true, descriptionKey: 'docs.field.query' },
      { name: 'perPage', type: 'integer', required: false,
        descriptionKey: 'docs.field.perPage', defaultValue: '20' },
      { name: 'cursor', type: 'string', required: false, descriptionKey: 'docs.field.cursor' },
      ...extraNames[kind].map((name): DocField => ({ name,
        type: name.endsWith('Seconds') ? 'number' : 'string', required: false,
        descriptionKey: name === 'orientation' ? 'docs.field.orientation' : 'docs.field.filter',
        discoveryPath: `${capabilityId[kind]}.limits` })),
    ],
    response: { data: { items: [items[kind]], total: 1, hasMore: false, nextCursor: null,
      attribution: { source: 'example', text: 'Example author / Example source',
        url: 'https://example.com/item' } } },
  });
}

const CAPABILITIES = makeMediaOperation({
  id: 'capabilities', path: '/api/v1/capabilities', method: 'GET', fields: [],
  response: { data: [
    { id: 'ai_image', kind: 'generate', label: { en: 'AI image', zh: 'AI image' },
      enabled: true, available: true, unavailableReason: null,
      limits: { models: ['public-image-model'], sizes: ['1024x1024', '2048x2048', '1280x720',
        '720x1280', '1024x576', '576x1024'], defaultSize: '2048x2048', promptMaxChars: 2000,
      maxCount: 4, maxReferenceImages: 1, watermarkDefault: true },
      quota: { unit: 'image', dailyLimit: 10, used: 1, remaining: 9,
        resetsAt: 1800057600000 } },
    { id: 'ai_video', kind: 'async', label: { en: 'AI video', zh: 'AI video' },
      enabled: true, available: true, unavailableReason: null,
      limits: { models: [{ id: 'public-video-model', label: 'Public video',
        profile: 'seedance_2', modes: ['description', 'keyframe', 'reference'],
        resolutions: ['480p', '720p', '1080p'], maxRefImages: 4,
        supportsLastFrame: true, supportsCameraFixed: false }],
      duration: { min: 4, max: 12, default: 5 }, aspectRatios: ['16:9', '9:16', '1:1'],
      promptMaxChars: 2000 },
      quota: { unit: 'video', dailyLimit: 0, used: 0, remaining: null,
        resetsAt: 1800057600000 } },
    { id: 'tts', kind: 'stream', label: { en: 'Speech', zh: 'Speech' },
      enabled: true, available: true, unavailableReason: null,
      limits: { voices: [{ id: 'discovered-voice', label: 'Voice', category: 'Example',
        language: 'en-US', generation: '2.0' }], defaultVoice: 'discovered-voice', maxChars: 1000,
      speed: { min: 0.5, max: 2, default: 1 }, formats: ['mp3'] },
      quota: { unit: 'thousand_chars', dailyLimit: 0, used: 0, remaining: null,
        resetsAt: 1800057600000 } },
    ...(['image_search', 'video_search', 'audio_search'] as const).map((id) => ({
      id, kind: 'search', label: { en: id, zh: id }, enabled: true, available: true,
      unavailableReason: null, limits: {
        image_search: { perPage: { max: 30, default: 20 },
          orientations: ['landscape', 'portrait', 'squarish'], colors: ['black_and_white',
            'black', 'white', 'yellow', 'orange', 'red', 'purple', 'magenta',
            'green', 'teal', 'blue'],
          orderBy: ['relevant', 'latest'] },
        video_search: { perPage: { max: 80, default: 20 },
          orientations: ['landscape', 'portrait', 'mixed'] },
        audio_search: { perPage: { max: 150, default: 20 },
          audioTypes: ['music', 'sound-effect', 'speech', 'ambient', 'nature'],
          sorts: ['score', 'downloads_desc', 'rating_desc', 'created_desc', 'created_asc',
            'duration_asc', 'duration_desc'], duration: { minSeconds: 0, maxSeconds: 3600 } },
      }[id],
      quota: { unit: 'search', dailyLimit: 0, used: 0, remaining: null,
        resetsAt: 1800057600000 },
    })),
  ] },
});

const IMAGE_EXAMPLE = IMAGE.examples[0]!;
export const MEDIA_OPERATIONS: readonly DocOperation[] = [
  CAPABILITIES,
  { ...IMAGE, examples: [...IMAGE.examples,
    { ...IMAGE_EXAMPLE, id: 'image-partial', titleKey: 'docs.example.partial',
      body: { prompt: 'A red apple on a white table', count: 2 },
      responseExample: { data: { assets: [ASSET_FIXTURE], failed: 1,
        errors: [{ code: 'upstream_unavailable', message: 'One image failed' }],
        model: 'public-image-model', latencyMs: 1000 } }, noteKeys: ['docs.image.billing'] },
    { ...IMAGE_EXAMPLE, id: 'image-uncertain', titleKey: 'docs.example.uncertain',
      body: { prompt: 'A red apple on a white table', count: 2 },
      responseExample: { data: { assets: [ASSET_FIXTURE], failed: 1,
        errors: [{ code: 'submission_unknown', message: 'Submission may be billed' }],
        model: 'public-image-model', latencyMs: 1000 } }, noteKeys: ['docs.image.billing'] },
  ] },
  VIDEO,
  { ...SPEECH, responseType: 'application/json | audio/mpeg',
    examples: [...SPEECH.examples, { ...SPEECH.examples[0]!, id: 'speech-bytes',
      titleKey: 'docs.example.binary', body: { text: 'Hello, world', response: 'stream' },
      responseKind: 'binary', responseContentTypes: ['audio/mpeg'],
      responseExample: undefined, noteKeys: ['docs.example.binaryNote'] }] },
  makeSearch('images'), makeSearch('videos'), makeSearch('sounds'),
];
