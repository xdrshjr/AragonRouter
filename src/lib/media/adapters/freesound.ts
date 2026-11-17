/**
 * Freesound sound search (spec §4.6, `audio_search_service.py`).
 *
 * Only the MP3 *previews* are used: the original files need OAuth2, which this gateway does
 * not implement, so `downloadUrl` is the high-quality preview (falling back to the low one).
 * The request always names its `fields`, which keeps each result small and stable.
 */

import { authHeadersFor, requirePreset } from '../presets';
import {
  AUDIO_DURATION_SECONDS,
  AUDIO_SEARCH_PAGE_SIZE,
  AUDIO_SORTS,
  AUDIO_SORT_ALIASES,
} from '../limits';
import type { Attribution } from '../types';
import { AUDIO_TYPE_KEYS, buildFreesoundFilter } from './freesound-filters';
import { buildSearchPage, convertResults, readSearchBase } from './search-common';
import type {
  AdapterContext,
  AdapterResponse,
  AudioSearchInput,
  AudioSearchItem,
  BuiltRequest,
  CapabilityAdapter,
  SearchPage,
} from './types';
import {
  invalidRequest,
  parseJsonRecord,
  pickIdentifier,
  pickNumber,
  pickRecord,
  pickString,
  readOptionalChoiceField,
  readOptionalNumberField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const FREESOUND_PRESET_ID = 'freesound';
export const FREESOUND_PATH = '/search/text/';
export const FREESOUND_FIELDS =
  'id,name,description,username,duration,previews,images,license,tags,filesize,type,' +
  'channels,bitrate,samplerate,num_downloads';

const SITE_BASE = 'https://freesound.org';

export const FREESOUND_ATTRIBUTION: Attribution = {
  source: 'Freesound',
  text: 'Sound previews provided by Freesound; each sound keeps its own license',
  url: SITE_BASE,
};

function resolveSortAlias(value: unknown): unknown {
  return typeof value === 'string' && Object.hasOwn(AUDIO_SORT_ALIASES, value)
    ? AUDIO_SORT_ALIASES[value]
    : value;
}

/** Map the reference implementation's bare `downloads` / `rating` to Freesound's values. */
function readSort(body: JsonRecord): string {
  const value = body.sort;
  if (value === undefined || value === null) return 'score';
  const official = resolveSortAlias(value);
  if (typeof official === 'string' && (AUDIO_SORTS as readonly string[]).includes(official)) {
    return official;
  }
  throw invalidRequest(`sort must be one of: ${AUDIO_SORTS.join(', ')}`, 'sort');
}

function normalizeAudioSearch(raw: unknown): AudioSearchInput {
  const body = requireBody(raw);
  const range = { min: AUDIO_DURATION_SECONDS.min, max: AUDIO_DURATION_SECONDS.max };
  const min = readOptionalNumberField(body, 'minDurationSeconds', range);
  const max = readOptionalNumberField(body, 'maxDurationSeconds', range);
  if (min !== undefined && max !== undefined && min > max) {
    throw invalidRequest(
      'minDurationSeconds must not exceed maxDurationSeconds',
      'minDurationSeconds',
    );
  }
  const input: AudioSearchInput = {
    ...readSearchBase(body, AUDIO_SEARCH_PAGE_SIZE),
    sort: readSort(body),
  };
  const audioType = readOptionalChoiceField(body, 'audioType', AUDIO_TYPE_KEYS);
  if (audioType !== undefined) input.audioType = audioType;
  if (min !== undefined) input.minDurationSeconds = min;
  if (max !== undefined) input.maxDurationSeconds = max;
  return input;
}

function buildAudioSearchRequest(input: AudioSearchInput, ctx: AdapterContext): BuiltRequest {
  const query: Record<string, string | number> = {
    query: input.query,
    page: input.page,
    page_size: input.perPage,
    fields: FREESOUND_FIELDS,
    sort: input.sort ?? 'score',
  };
  const filter = buildFreesoundFilter(input);
  if (filter !== undefined) query.filter = filter;
  return {
    method: 'GET',
    path: FREESOUND_PATH,
    query,
    headers: authHeadersFor(requirePreset(FREESOUND_PRESET_ID), ctx.secret, ctx.params),
  };
}

function readTags(sound: JsonRecord): string[] {
  const tags = sound.tags;
  if (typeof tags === 'string') {
    return tags.split(',').map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  }
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string') : [];
}

function readAuthor(sound: JsonRecord): AudioSearchItem['author'] {
  const username = pickString(sound, 'username');
  return {
    name: username ?? 'Unknown',
    url: username === null ? null : `${SITE_BASE}/people/${encodeURIComponent(username)}/`,
  };
}

function readPageUrl(id: string, sound: JsonRecord): string {
  const username = pickString(sound, 'username');
  return username === null
    ? `${SITE_BASE}/s/${id}/`
    : `${SITE_BASE}/people/${encodeURIComponent(username)}/sounds/${id}/`;
}

/** The fields a sound may lack: they are left out rather than sent as nulls. */
function readOptionalSoundFields(sound: JsonRecord): Partial<AudioSearchItem> {
  const fields: Partial<AudioSearchItem> = {};
  const images = pickRecord(sound, 'images') ?? {};
  const waveform = pickString(images, 'waveform_m') ?? pickString(images, 'waveform_l');
  const sizeBytes = pickNumber(sound, 'filesize');
  const channels = pickNumber(sound, 'channels');
  const sampleRate = pickNumber(sound, 'samplerate');
  if (waveform !== null) fields.waveformUrl = waveform;
  if (sizeBytes !== null) fields.sizeBytes = sizeBytes;
  if (channels !== null) fields.channels = channels;
  if (sampleRate !== null) fields.sampleRate = sampleRate;
  return fields;
}

function convertSound(sound: JsonRecord): AudioSearchItem | null {
  const id = pickIdentifier(sound, 'id');
  const previews = pickRecord(sound, 'previews') ?? {};
  const previewUrl =
    pickString(previews, 'preview-hq-mp3') ?? pickString(previews, 'preview-lq-mp3');
  if (id === null || previewUrl === null) return null;
  const duration = pickNumber(sound, 'duration');
  return {
    id,
    name: pickString(sound, 'name') ?? 'Unknown',
    description: pickString(sound, 'description'),
    durationMs: duration === null ? null : Math.round(duration * 1000),
    tags: readTags(sound),
    license: pickString(sound, 'license'),
    author: readAuthor(sound),
    previewUrl,
    downloadUrl: previewUrl,
    pageUrl: readPageUrl(id, sound),
    ...readOptionalSoundFields(sound),
  };
}

function interpretAudioSearch(
  res: AdapterResponse,
  input: AudioSearchInput,
): SearchPage<AudioSearchItem> {
  const body = parseJsonRecord(res.body, 'the audio search response');
  const items = convertResults(body, 'results', convertSound);
  return buildSearchPage({
    items,
    total: pickNumber(body, 'count') ?? items.length,
    // Freesound names the next page's URL exactly when there is one.
    hasMore: pickString(body, 'next') !== null,
    page: input.page,
    attribution: FREESOUND_ATTRIBUTION,
  });
}

export const freesoundAdapter: CapabilityAdapter<AudioSearchInput, SearchPage<AudioSearchItem>> = {
  presetId: FREESOUND_PRESET_ID,
  normalize: normalizeAudioSearch,
  supports: () => true,
  buildRequest: buildAudioSearchRequest,
  interpretResponse: interpretAudioSearch,
};
