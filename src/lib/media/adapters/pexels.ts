/**
 * Pexels video search (spec §4.5, `video_search_service.py`).
 *
 * The key travels bare in `Authorization` (no scheme prefix). Each result offers many
 * encodings; `selectPexelsVideoFile` picks the one the gateway will preview and save.
 */

import { authHeadersFor, requirePreset } from '../presets';
import { VIDEO_SEARCH_ORIENTATIONS, VIDEO_SEARCH_PAGE_SIZE } from '../limits';
import type { Attribution } from '../types';
import { buildSearchPage, convertResults, readSearchBase } from './search-common';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
  CapabilityAdapter,
  SearchPage,
  VideoSearchInput,
  VideoSearchItem,
} from './types';
import {
  isRecord,
  parseJsonRecord,
  pickArray,
  pickIdentifier,
  pickNumber,
  pickRecord,
  pickString,
  readChoiceField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const PEXELS_PRESET_ID = 'pexels';
export const PEXELS_PATH = '/videos/search';

export const PEXELS_ATTRIBUTION: Attribution = {
  source: 'Pexels',
  text: 'Videos provided by Pexels',
  url: 'https://www.pexels.com',
};

const HD_SIZE = { width: 1280, height: 720 } as const;
const SD_SIZE = { width: 640, height: 360 } as const;

/** The part of a Pexels `video_files` entry the selection looks at. */
export interface PexelsVideoFile {
  width?: number | null;
  height?: number | null;
  link?: string | null;
}

function hasSize(file: PexelsVideoFile, size: { width: number; height: number }): boolean {
  return file.width === size.width && file.height === size.height;
}

function areaOf(file: PexelsVideoFile): number {
  return (file.width ?? 0) * (file.height ?? 0);
}

/**
 * Pick the encoding to use: 1280x720 first, then 640x360, otherwise the median by area
 * (the list sorted by ascending area, element `floor(n / 2)`). Does not modify its input.
 */
export function selectPexelsVideoFile<T extends PexelsVideoFile>(
  files: readonly T[],
): T | undefined {
  if (files.length === 0) return undefined;
  const hd = files.find((file) => hasSize(file, HD_SIZE));
  if (hd) return hd;
  const sd = files.find((file) => hasSize(file, SD_SIZE));
  if (sd) return sd;
  const byArea = [...files].sort((left, right) => areaOf(left) - areaOf(right));
  return byArea[Math.floor(byArea.length / 2)];
}

function normalizeVideoSearch(raw: unknown): VideoSearchInput {
  const body = requireBody(raw);
  return {
    ...readSearchBase(body, VIDEO_SEARCH_PAGE_SIZE),
    orientation: readChoiceField(body, 'orientation', VIDEO_SEARCH_ORIENTATIONS, 'mixed'),
  };
}

function buildVideoSearchRequest(input: VideoSearchInput, ctx: AdapterContext): BuiltRequest {
  const query: Record<string, string | number> = {
    query: input.query,
    page: input.page,
    per_page: input.perPage,
  };
  // `mixed` is this gateway's word for "do not filter"; Pexels has no such value.
  if (input.orientation === 'landscape' || input.orientation === 'portrait') {
    query.orientation = input.orientation;
  }
  return {
    method: 'GET',
    path: PEXELS_PATH,
    query,
    headers: authHeadersFor(requirePreset(PEXELS_PRESET_ID), ctx.secret, ctx.params),
  };
}

function isPlayableFile(entry: JsonRecord): boolean {
  const fileType = pickString(entry, 'file_type');
  // Streaming playlists (HLS) have no fixed file to save.
  return pickString(entry, 'link') !== null && (fileType === null || fileType.startsWith('video/'));
}

function readVideoFiles(video: JsonRecord): PexelsVideoFile[] {
  const entries = pickArray(video, 'video_files') ?? [];
  return entries.filter(isRecord).filter(isPlayableFile).map((entry) => ({
    width: pickNumber(entry, 'width'),
    height: pickNumber(entry, 'height'),
    link: pickString(entry, 'link'),
  }));
}

function readCover(video: JsonRecord): string | null {
  const cover = pickString(video, 'image');
  if (cover !== null) return cover;
  const first = pickArray(video, 'video_pictures')?.[0];
  return isRecord(first) ? pickString(first, 'picture') : null;
}

function convertVideo(video: JsonRecord): VideoSearchItem | null {
  const id = pickIdentifier(video, 'id');
  const file = selectPexelsVideoFile(readVideoFiles(video));
  if (id === null || file === undefined || !file.link) return null;
  const duration = pickNumber(video, 'duration');
  const user = pickRecord(video, 'user') ?? {};
  return {
    id,
    width: file.width ?? pickNumber(video, 'width'),
    height: file.height ?? pickNumber(video, 'height'),
    durationMs: duration === null ? null : Math.round(duration * 1000),
    thumbUrl: readCover(video),
    previewUrl: file.link,
    downloadUrl: file.link,
    author: { name: pickString(user, 'name') ?? 'Unknown', url: pickString(user, 'url') },
    pageUrl: pickString(video, 'url'),
  };
}

function interpretVideoSearch(
  res: AdapterResponse,
  input: VideoSearchInput,
): SearchPage<VideoSearchItem> {
  const body = parseJsonRecord(res.body, 'the video search response');
  const items = convertResults(body, 'videos', convertVideo);
  const total = pickNumber(body, 'total_results') ?? items.length;
  return buildSearchPage({
    items,
    total,
    // Pexels names the next page's URL exactly when there is one.
    hasMore: pickString(body, 'next_page') !== null,
    page: input.page,
    attribution: PEXELS_ATTRIBUTION,
  });
}

export const pexelsAdapter: CapabilityAdapter<VideoSearchInput, SearchPage<VideoSearchItem>> = {
  presetId: PEXELS_PRESET_ID,
  normalize: normalizeVideoSearch,
  supports: () => true,
  buildRequest: buildVideoSearchRequest,
  interpretResponse: interpretVideoSearch,
};
