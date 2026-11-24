/**
 * Paged search over the three catalogue capabilities (spec §5.7.D).
 *
 * One function serves images, videos and sounds. The first page tries the enabled upstreams
 * in order; a continuation is *bound to the upstream that produced the page* (its id travels
 * in the cursor), because another upstream's page 2 is a different result set. A cursor that
 * names an upstream that is gone, disabled, or from another capability is `invalid_cursor`.
 *
 * The page number reaches the adapter through the request fields the gateway builds, not
 * through the upstream's static parameters (lesson L-11: reading it from `ctx.params` pinned
 * every search to page one).
 */

import type { CapabilityAdapter, SearchPage } from '../adapters/types';
import { decodeCursor, encodeCursor } from '../adapters/cursor';
import {
  getAudioSearchAdapter,
  getImageSearchAdapter,
  getVideoSearchAdapter,
} from '../adapters/registry';
import { MediaValidationError } from '../errors';
import { failureDetailField, failureLogFields, logMediaRequest } from '../logging';
import { getProvider } from '../providers/repository';
import type { Attribution, CapabilityId, CapabilityProviderRow, MediaCaller } from '../types';
import { admit } from './admission';
import { runAttempts, type AttemptSuccess } from './attempt';
import { planCandidates } from './candidates';

/** The path segment of `POST /api/v1/media/search/{kind}`. */
export type SearchKind = 'images' | 'videos' | 'sounds';

export const SEARCH_CAPABILITY: Readonly<Record<SearchKind, CapabilityId>> = {
  images: 'image_search',
  videos: 'video_search',
  sounds: 'audio_search',
};

type SearchAdapterLookup = (
  presetId: string,
) => CapabilityAdapter<unknown, SearchPage<Record<string, unknown>>>;

/**
 * One lookup per search kind. The three adapters have different item shapes; the gateway only
 * moves them through, so they are viewed here as one generic page of records.
 */
const SEARCH_ADAPTERS: Readonly<Record<SearchKind, SearchAdapterLookup>> = {
  images: getImageSearchAdapter as unknown as SearchAdapterLookup,
  videos: getVideoSearchAdapter as unknown as SearchAdapterLookup,
  sounds: getAudioSearchAdapter as unknown as SearchAdapterLookup,
};

export interface SearchRequest {
  caller: MediaCaller;
  kind: SearchKind;
  body: Record<string, unknown>;
  path: string;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface SearchResult {
  items: Array<Record<string, unknown>>;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
  attribution: Attribution;
}

interface Continuation {
  page: number;
  provider: CapabilityProviderRow | null;
}

/** Resolve the cursor into a page number and, for a continuation, its upstream. */
function readContinuation(cursor: unknown, capabilityId: CapabilityId): Continuation {
  if (cursor === undefined || cursor === null || cursor === '') return { page: 1, provider: null };
  if (typeof cursor !== 'string') {
    throw new MediaValidationError('must be a string', 'invalid_cursor', 'cursor');
  }
  const decoded = decodeCursor(cursor);
  const provider = getProvider(decoded.providerId);
  const usable =
    provider !== undefined &&
    Number(provider.enabled) === 1 &&
    provider.capability_id === capabilityId;
  if (!usable) {
    throw new MediaValidationError(
      'the cursor refers to an upstream that is no longer available; search again',
      'invalid_cursor',
      'cursor',
    );
  }
  return { page: decoded.page, provider };
}

interface SearchLog {
  request: SearchRequest;
  startedAt: number;
  /** Units the search used up once its refund was made. */
  units: number;
  won?: AttemptSuccess<unknown>;
  failure?: unknown;
}

function logSearch(entry: SearchLog): void {
  const { request, won } = entry;
  const failed = entry.failure === undefined ? undefined : failureLogFields(entry.failure);
  logMediaRequest({
    path: request.path,
    capability: SEARCH_CAPABILITY[request.kind],
    caller: request.caller,
    status: failed ? failed.status : 200,
    error: failed ? failed.error : null,
    // The transport sentence behind the failure that dead-ends `submission_unknown` on video.
    errorDetail: failureDetailField(entry.failure),
    latencyMs: (request.now ?? Date.now)() - entry.startedAt,
    upstream: won?.provider.name ?? null,
    providerId: won?.provider.id ?? null,
    credentialId: won?.credentialId ?? null,
    attempts: won?.providerAttempts ?? null,
    credentialAttempts: won?.credentialAttempts ?? null,
    egress: won?.egress ? { ...won.egress, attempts: won.nodeAttempts } : null,
    units: entry.units,
  });
}

/** The continuation of a page is bound to the upstream that produced it. */
function toSearchResult(
  found: SearchPage<Record<string, unknown>>,
  providerId: string,
): SearchResult {
  return {
    items: found.items,
    total: found.total,
    hasMore: found.hasMore,
    nextCursor:
      found.nextPage === null ? null : encodeCursor({ providerId, page: found.nextPage }),
    attribution: found.attribution,
  };
}

/**
 * Run one search.
 *
 * @throws MediaError for a refusal, `invalid_cursor` / `invalid_request` for a bad field, and
 *   the classified upstream failure. A failed search gives its quota unit back.
 */
export async function searchCapability(request: SearchRequest): Promise<SearchResult> {
  const { caller, kind, body } = request;
  const capabilityId = SEARCH_CAPABILITY[kind];
  const { page, provider: bound } = readContinuation(body.cursor, capabilityId);
  const admission = admit(caller, capabilityId, 1);
  const startedAt = (request.now ?? Date.now)();
  try {
    const { cursor: ignored, ...fields } = body;
    void ignored;
    const plan = planCandidates({
      capabilityId,
      raw: { ...fields, page },
      now: startedAt,
      adapterFor: SEARCH_ADAPTERS[kind],
      onlyProvider: bound ?? undefined,
    });
    const won = await runAttempts<SearchPage<Record<string, unknown>>>({
      candidates: plan.providers,
      call: plan.call,
      idempotent: true,
      signal: request.signal,
      now: request.now,
      fetchImpl: request.fetchImpl,
    });
    if (!won.output) throw new MediaValidationError('the upstream returned no page');
    logSearch({ request, startedAt, won, units: admission.consumedUnits() });
    return toSearchResult(won.output, won.provider.id);
  } catch (error) {
    admission.refund();
    logSearch({ request, startedAt, units: admission.consumedUnits(), failure: error });
    throw error;
  } finally {
    admission.release();
  }
}
