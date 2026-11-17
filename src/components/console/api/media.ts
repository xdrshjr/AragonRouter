import type {
  AssetDto,
  CapabilityClientDto,
  JobDto,
} from '@/components/console/capability-types';
import {
  normalizeAsset,
  normalizeCancelResult,
  normalizeCapability,
  normalizeImageResult,
  normalizeIngestResult,
  normalizeJob,
  normalizeJobEnvelope,
  normalizeSearchPage,
  normalizeSpeechResult,
} from './media-shapes';
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  IngestRequest,
  JobCancelResult,
  MyAssetsQuery,
  MyJobsQuery,
  SearchKind,
  SearchPageDto,
  SearchRequest,
  SpeechRequest,
  SpeechResult,
  VideoGenerationRequest,
} from './media-types';
import { capabilityRequest, meRequest, unwrapData, unwrapList } from './transport';

/**
 * The member Studio's client: `/api/v1/capabilities` and `/api/v1/media/**` through the
 * session cookie (`capabilityRequest`), plus the caller's own lists under `/api/me/media/**`.
 *
 * Same transport, envelopes and 401 policy as every other scope; only the paths differ. The
 * Studio never builds a URL of its own: an asset is always read through the same-origin
 * `asset.url` the server returned, so no request can leave the origin.
 */

/** `GET /api/v1/capabilities`: availability, form enumerations and today's quota. */
export async function listMediaCapabilities(signal?: AbortSignal): Promise<CapabilityClientDto[]> {
  const payload = await capabilityRequest('/capabilities', { signal });
  const rows = unwrapList<unknown>(payload).data;
  return rows.flatMap((row) => {
    const capability = normalizeCapability(row);
    return capability === null ? [] : [capability];
  });
}

/** `POST /api/v1/media/images/generations`: one batch of one to four images. */
export async function generateMediaImages(
  request: ImageGenerationRequest,
  signal?: AbortSignal,
): Promise<ImageGenerationResult> {
  const payload = await capabilityRequest('/media/images/generations', {
    method: 'POST',
    body: request,
    signal,
  });
  return normalizeImageResult(unwrapData<unknown>(payload));
}

/** `POST /api/v1/media/videos/generations`: accepted as a job (202), never a finished video. */
export async function submitMediaVideo(
  request: VideoGenerationRequest,
  signal?: AbortSignal,
): Promise<JobDto> {
  const payload = await capabilityRequest('/media/videos/generations', {
    method: 'POST',
    body: request,
    signal,
  });
  return normalizeJobEnvelope(unwrapData<unknown>(payload));
}

/** `GET /api/v1/media/jobs/{id}`: the poll of one job. */
export async function getMediaJob(id: string, signal?: AbortSignal): Promise<JobDto> {
  const payload = await capabilityRequest(`/media/jobs/${encodeURIComponent(id)}`, { signal });
  return normalizeJobEnvelope(unwrapData<unknown>(payload));
}

/**
 * `POST /api/v1/media/jobs/{id}/cancel`. The job stops here, the upstream task does not: the
 * answer says so, and the caller must repeat it to the member.
 */
export async function cancelMediaJob(id: string, signal?: AbortSignal): Promise<JobCancelResult> {
  const payload = await capabilityRequest(`/media/jobs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    signal,
  });
  return normalizeCancelResult(unwrapData<unknown>(payload));
}

/** `POST /api/v1/media/audio/speech` with `response: 'url'`: the clip lands in the library. */
export async function synthesizeMediaSpeech(
  request: SpeechRequest,
  signal?: AbortSignal,
): Promise<SpeechResult> {
  const payload = await capabilityRequest('/media/audio/speech', {
    method: 'POST',
    body: request,
    signal,
  });
  return normalizeSpeechResult(unwrapData<unknown>(payload));
}

/** `POST /api/v1/media/search/{images|videos|sounds}`: one page of the catalogue. */
export async function searchMedia(
  kind: SearchKind,
  request: SearchRequest,
  signal?: AbortSignal,
): Promise<SearchPageDto> {
  const payload = await capabilityRequest(`/media/search/${kind}`, {
    method: 'POST',
    body: request,
    signal,
  });
  return normalizeSearchPage(unwrapData<unknown>(payload));
}

/** `POST /api/v1/media/ingest`: save a search result into "my assets". */
export async function ingestMediaAsset(
  request: IngestRequest,
  signal?: AbortSignal,
): Promise<AssetDto> {
  const payload = await capabilityRequest('/media/ingest', {
    method: 'POST',
    body: request,
    signal,
  });
  return normalizeIngestResult(unwrapData<unknown>(payload));
}

/**
 * `DELETE /api/v1/media/assets/{id}`: idempotent, 204, someone else's asset is a 404. Named
 * for the member because the administrator surface has its own `deleteMediaAsset`.
 */
export async function deleteMyMediaAsset(id: string, signal?: AbortSignal): Promise<void> {
  await capabilityRequest(`/media/assets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
}

/** Largest page the member lists accept; the server clamps to it as well. */
const MY_LIST_MAX_LIMIT = 100;

function buildMyListQuery(
  filter: Record<string, string | null | undefined>,
  limit?: number,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filter)) {
    if (typeof value === 'string' && value.trim().length > 0) params.set(name, value.trim());
  }
  if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 1) {
    params.set('limit', String(Math.min(Math.trunc(limit), MY_LIST_MAX_LIMIT)));
  }
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

/** `GET /api/me/media/assets`: the caller's own assets, newest first, one keyset page. */
export async function listMyMediaAssets(
  query: MyAssetsQuery = {},
  signal?: AbortSignal,
): Promise<{ data: AssetDto[]; nextCursor: string | null }> {
  const suffix = buildMyListQuery({ kind: query.kind, cursor: query.cursor }, query.limit);
  const page = unwrapList<unknown>(await meRequest(`/media/assets${suffix}`, { signal }));
  return { data: page.data.map(normalizeAsset), nextCursor: page.nextCursor };
}

/** `GET /api/me/media/jobs`: the caller's own video jobs, newest first, one keyset page. */
export async function listMyMediaJobs(
  query: MyJobsQuery = {},
  signal?: AbortSignal,
): Promise<{ data: JobDto[]; nextCursor: string | null }> {
  const suffix = buildMyListQuery({ status: query.status, cursor: query.cursor }, query.limit);
  const page = unwrapList<unknown>(await meRequest(`/media/jobs${suffix}`, { signal }));
  return { data: page.data.map(normalizeJob), nextCursor: page.nextCursor };
}
