/**
 * Unsplash photo search (spec §4.4, `image_search_service.py`).
 *
 * One page per call: the gateway turns the cursor into `page`. Unsplash reports its rate
 * limit as 403, which the classifier (not this file) maps to `rate_limited`. Photos are
 * shown through Unsplash's own CDN URLs, and `downloadLocation` is carried through so the
 * gateway can ping it on save - after it has proven the URL is Unsplash's own (RV-1).
 */

import { authHeadersFor, requirePreset } from '../presets';
import {
  IMAGE_SEARCH_COLORS,
  IMAGE_SEARCH_ORDERS,
  IMAGE_SEARCH_ORIENTATIONS,
  IMAGE_SEARCH_PAGE_SIZE,
} from '../limits';
import type { Attribution } from '../types';
import { buildSearchPage, convertResults, readSearchBase } from './search-common';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
  CapabilityAdapter,
  ImageSearchInput,
  ImageSearchItem,
  SearchPage,
} from './types';
import {
  parseJsonRecord,
  pickIdentifier,
  pickNumber,
  pickRecord,
  pickString,
  readChoiceField,
  readOptionalChoiceField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const UNSPLASH_PRESET_ID = 'unsplash';
export const UNSPLASH_PATH = '/search/photos';
const PROFILE_BASE = 'https://unsplash.com/@';

export const UNSPLASH_ATTRIBUTION: Attribution = {
  source: 'Unsplash',
  text: 'Photos provided by Unsplash',
  url: 'https://unsplash.com',
};

function normalizeImageSearch(raw: unknown): ImageSearchInput {
  const body = requireBody(raw);
  const input: ImageSearchInput = {
    ...readSearchBase(body, IMAGE_SEARCH_PAGE_SIZE),
    orderBy: readChoiceField(body, 'orderBy', IMAGE_SEARCH_ORDERS, 'relevant'),
  };
  const orientation = readOptionalChoiceField(body, 'orientation', IMAGE_SEARCH_ORIENTATIONS);
  const color = readOptionalChoiceField(body, 'color', IMAGE_SEARCH_COLORS);
  if (orientation !== undefined) input.orientation = orientation;
  if (color !== undefined) input.color = color;
  return input;
}

function buildImageSearchRequest(input: ImageSearchInput, ctx: AdapterContext): BuiltRequest {
  const query: Record<string, string | number> = {
    query: input.query,
    page: input.page,
    per_page: input.perPage,
    order_by: input.orderBy ?? 'relevant',
  };
  if (input.orientation !== undefined) query.orientation = input.orientation;
  if (input.color !== undefined) query.color = input.color;
  return {
    method: 'GET',
    path: UNSPLASH_PATH,
    query,
    headers: authHeadersFor(requirePreset(UNSPLASH_PRESET_ID), ctx.secret, ctx.params),
  };
}

interface PhotoUrls {
  thumbUrl: string;
  previewUrl: string;
  downloadUrl: string;
}

/** `small` is a grid thumbnail, `regular` the preview, `full` the file to save. */
function pickPhotoUrls(photo: JsonRecord): PhotoUrls | null {
  const urls = pickRecord(photo, 'urls') ?? {};
  const regular = pickString(urls, 'regular');
  const small = pickString(urls, 'small') ?? pickString(urls, 'thumb');
  const thumbUrl = small ?? regular;
  const previewUrl = regular ?? small;
  const downloadUrl = pickString(urls, 'full') ?? regular;
  if (thumbUrl === null || previewUrl === null || downloadUrl === null) return null;
  return { thumbUrl, previewUrl, downloadUrl };
}

function readPhotoAuthor(photo: JsonRecord): ImageSearchItem['author'] {
  const user = pickRecord(photo, 'user') ?? {};
  const username = pickString(user, 'username');
  return {
    name: pickString(user, 'name') ?? 'Unknown',
    url: username === null ? null : `${PROFILE_BASE}${encodeURIComponent(username)}`,
  };
}

function convertPhoto(photo: JsonRecord): ImageSearchItem | null {
  const id = pickIdentifier(photo, 'id');
  const urls = pickPhotoUrls(photo);
  if (id === null || urls === null) return null;
  const links = pickRecord(photo, 'links') ?? {};
  const item: ImageSearchItem = {
    id,
    description: pickString(photo, 'description') ?? pickString(photo, 'alt_description'),
    width: pickNumber(photo, 'width'),
    height: pickNumber(photo, 'height'),
    color: pickString(photo, 'color'),
    ...urls,
    author: readPhotoAuthor(photo),
    pageUrl: pickString(links, 'html'),
  };
  const downloadLocation = pickString(links, 'download_location');
  if (downloadLocation !== null) item.downloadLocation = downloadLocation;
  return item;
}

function hasMorePages(body: JsonRecord, input: ImageSearchInput, total: number): boolean {
  const totalPages = pickNumber(body, 'total_pages');
  if (totalPages !== null) return input.page < totalPages;
  return input.page * input.perPage < total;
}

function interpretImageSearch(
  res: AdapterResponse,
  input: ImageSearchInput,
): SearchPage<ImageSearchItem> {
  const body = parseJsonRecord(res.body, 'the image search response');
  const items = convertResults(body, 'results', convertPhoto);
  const total = pickNumber(body, 'total') ?? items.length;
  return buildSearchPage({
    items,
    total,
    hasMore: hasMorePages(body, input, total),
    page: input.page,
    attribution: UNSPLASH_ATTRIBUTION,
  });
}

export const unsplashAdapter: CapabilityAdapter<ImageSearchInput, SearchPage<ImageSearchItem>> = {
  presetId: UNSPLASH_PRESET_ID,
  normalize: normalizeImageSearch,
  supports: () => true,
  buildRequest: buildImageSearchRequest,
  interpretResponse: interpretImageSearch,
};
