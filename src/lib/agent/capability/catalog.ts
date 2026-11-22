import { MEDIA_OPERATIONS } from '@/shared/api-docs/media-operations';
import type { DocOperation } from '@/shared/api-docs/types';
import type { CapabilityId } from '@/lib/media/types';

/**
 * What the gateway says about one capability in a card (spec CA 5.4). Every field is a code
 * constant: nothing a user, a model or an administrator wrote can end up here (CA-INV-4).
 */
export interface HintSpec {
  id: CapabilityId;
  /** One line of purpose (protocol text, English); also the fast model's catalogue line. */
  summary: string;
  /** The `MEDIA_OPERATIONS` id the request shape is derived from. */
  operationId: string;
  /** How the result is fetched: one fixed line. */
  resultLine: string;
  /** Extra fixed rules, each at most 140 characters, at most two. */
  rules: readonly string[];
  /** Asynchronous capabilities need continuation hints and polling advice. */
  isAsync: boolean;
  /** Paid and slow capabilities carry the "confirm with the user first" clause. */
  isCostly: boolean;
  /** Plural unit of the daily quota ("images"). */
  quotaLabel: string;
  /** The one optional field shown next to the required ones in the call line. */
  extraKey?: string;
  /** The path fragment a history scan looks for to see that the capability was used. */
  pathFragment: string;
}

const DOWNLOAD_RESULT =
  'Result: {"data":{"assets":[{"url":"/api/v1/media/assets/<id>",…}]}}. Download the url with ' +
  'the same Auth header, save it in the project, and tell the user the path.';

const SEARCH_RESULT =
  'Result: {"data":{"items":[…],"attribution":{…}}}. Results carry required attribution: keep ' +
  'the author and source. To keep a file, see the guide (ingest).';

/**
 * Exhaustive on purpose: a `Record` keyed by `CapabilityId` stops compiling the day a seventh
 * capability is added, which is how the awareness layer is told to learn about it.
 */
export const CAPABILITY_HINTS: Record<CapabilityId, HintSpec> = {
  ai_image: {
    id: 'ai_image',
    summary: 'Generate images from a text prompt',
    operationId: 'image-generation',
    resultLine: DOWNLOAD_RESULT,
    rules: [],
    isAsync: false,
    isCostly: false,
    quotaLabel: 'images',
    extraKey: 'count',
    pathFragment: '/media/images/generations',
  },
  ai_video: {
    id: 'ai_video',
    summary: 'Generate a short video (asynchronous)',
    operationId: 'video-generation',
    resultLine:
      'Result: 202 {"data":{"job":{"id":"<job>"}}}. Poll GET /api/v1/media/jobs/<job> every ' +
      '10-15 s until status is succeeded (asset.url) or failed; it can take minutes.',
    rules: ['Paid and slow: confirm with the user first unless they explicitly asked for a video.'],
    isAsync: true,
    isCostly: true,
    quotaLabel: 'videos',
    extraKey: 'duration',
    pathFragment: '/media/videos/generations',
  },
  tts: {
    id: 'tts',
    summary: 'Turn text into speech audio',
    operationId: 'speech',
    resultLine:
      'Result: {"data":{"asset":{"url":"/api/v1/media/assets/<id>",…}}}. Download the url with ' +
      'the same Auth header and save it in the project.',
    rules: ['The per-call text limit is in the guide.'],
    isAsync: false,
    isCostly: false,
    quotaLabel: 'thousand characters',
    extraKey: 'response',
    pathFragment: '/media/audio/speech',
  },
  image_search: {
    id: 'image_search',
    summary: 'Find stock photos',
    operationId: 'images-search',
    resultLine: SEARCH_RESULT,
    rules: [],
    isAsync: false,
    isCostly: false,
    quotaLabel: 'searches',
    extraKey: 'perPage',
    pathFragment: '/media/search/images',
  },
  video_search: {
    id: 'video_search',
    summary: 'Find stock video clips',
    operationId: 'videos-search',
    resultLine: SEARCH_RESULT,
    rules: [],
    isAsync: false,
    isCostly: false,
    quotaLabel: 'searches',
    extraKey: 'perPage',
    pathFragment: '/media/search/videos',
  },
  audio_search: {
    id: 'audio_search',
    summary: 'Find sound effects and samples',
    operationId: 'sounds-search',
    resultLine: SEARCH_RESULT,
    rules: ['Check the license field of each result before using it.'],
    isAsync: false,
    isCostly: false,
    quotaLabel: 'searches',
    extraKey: 'perPage',
    pathFragment: '/media/search/sounds',
  },
};

/** The documented operation a spec derives its request shape from. */
export function operationOf(spec: HintSpec): DocOperation {
  const operation = MEDIA_OPERATIONS.find((entry) => entry.id === spec.operationId);
  if (!operation) throw new Error(`capability hint ${spec.id}: unknown operation ${spec.operationId}`);
  return operation;
}

/**
 * `POST /api/v1/media/images/generations {"prompt":"…","count":1}`: the method and path of the
 * documented operation, the required fields (placeholder `…`) and `extraKey` with the value
 * the documentation's first example uses. Derived, never written by hand, so the cards cannot
 * drift from the API documentation (the catalog contract test compares them).
 */
export function buildCallLine(spec: HintSpec): string {
  const operation = operationOf(spec);
  const example = operation.examples[0]?.body ?? {};
  const shape: Record<string, unknown> = {};
  for (const field of operation.fields) {
    if (field.required) shape[field.name] = '…';
  }
  if (spec.extraKey && spec.extraKey in example) shape[spec.extraKey] = example[spec.extraKey];
  return `${operation.method} ${operation.path} ${JSON.stringify(shape)}`;
}

/** One line of the fast model's catalogue (spec CA appendix B). */
export function catalogueLine(id: CapabilityId): string {
  const summary = CAPABILITY_HINTS[id].summary.replace(/ \(asynchronous\)$/, '');
  return `- ${id}: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`;
}
