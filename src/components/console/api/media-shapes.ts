import {
  CAPABILITY_IDS,
  type AssetDto,
  type AssetKind,
  type AssetOrigin,
  type Attribution,
  type CapabilityClientDto,
  type CapabilityId,
  type CapabilityKind,
  type CapabilityQuotaDto,
  type JobDto,
  type JobErrorCode,
  type JobParamsDto,
  type JobPhase,
  type JobStatus,
  type QuotaUnit,
  type UnavailableReason,
} from '@/components/console/capability-types';
import type {
  ImageGenerationResult,
  JobCancelResult,
  SearchItemDto,
  SearchPageDto,
  SpeechResult,
} from './media-types';
import { protocolShapeError, readIdentifier, readOptionalText } from './shapes';

/**
 * Shape readers of the member Studio client (`./media`); the types they produce are in
 * `./media-types`.
 *
 * The Studio is the only caller of these endpoints, and it must keep working when the server
 * adds a field or a value, so every reader here refuses only what it cannot address (an id, a
 * URL, a status it would mis-render) and defaults everything optional. A field that drifts is
 * therefore a blank value on one card, never a blank page (lesson L-2).
 */

const ASSET_KINDS: readonly AssetKind[] = ['image', 'video', 'audio'];
const ASSET_ORIGINS: readonly AssetOrigin[] = ['generated', 'ingest', 'admin_test'];
const JOB_STATUSES: readonly JobStatus[] = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'expired',
  'cancelled',
];
const JOB_PHASES: readonly JobPhase[] = ['queued', 'generating', 'downloading', 'ready'];
const CAPABILITY_KINDS: readonly CapabilityKind[] = ['generate', 'async', 'stream', 'search'];
const UNAVAILABLE_REASONS: readonly UnavailableReason[] = [
  'capability_disabled',
  'tier_denied',
  'capability_not_configured',
];

/** The unit a capability's quota is counted in, for a payload that left it out. */
const DEFAULT_QUOTA_UNIT: Readonly<Record<CapabilityId, QuotaUnit>> = {
  ai_image: 'image',
  ai_video: 'video',
  tts: 'thousand_chars',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

const DEFAULT_KIND: Readonly<Record<CapabilityId, CapabilityKind>> = {
  ai_image: 'generate',
  ai_video: 'async',
  tts: 'stream',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw protocolShapeError(what);
  }
  return value as Record<string, unknown>;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readNonNegative(value: unknown, fallback: number): number {
  const number = readFiniteNumber(value);
  return number !== null && number >= 0 ? number : fallback;
}

function readOneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function readAttribution(value: unknown): Attribution | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const text = typeof record.text === 'string' ? record.text : '';
  const url = typeof record.url === 'string' ? record.url : '';
  const source = typeof record.source === 'string' ? record.source : '';
  if (source === '' && text === '' && url === '') return null;
  return { source, text, url };
}

/**
 * One asset. Its id and its same-origin `url` are what every action needs, so a row without
 * either is refused; the rest defaults.
 */
export function normalizeAsset(raw: unknown): AssetDto {
  const record = asRecord(raw, 'asset');
  const kind = readOneOf(record.kind, ASSET_KINDS);
  if (kind === null) throw protocolShapeError('asset');
  return {
    id: readIdentifier(record.id, 'asset'),
    kind,
    mime: readOptionalText(record.mime) ?? '',
    bytes: readNonNegative(record.bytes, 0),
    width: readFiniteNumber(record.width),
    height: readFiniteNumber(record.height),
    durationMs: readFiniteNumber(record.durationMs),
    url: readIdentifier(record.url, 'asset'),
    title: readOptionalText(record.title),
    origin: readOneOf(record.origin, ASSET_ORIGINS) ?? 'generated',
    createdAt: readNonNegative(record.createdAt, 0),
    expiresAt: readFiniteNumber(record.expiresAt),
    attribution: readAttribution(record.attribution),
  };
}

function readJobParams(value: unknown): JobParamsDto {
  const record =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const prompt = typeof record.prompt === 'string' ? record.prompt : undefined;
  return {
    ...(prompt === undefined ? {} : { prompt }),
    promptChars: readNonNegative(record.promptChars, prompt?.length ?? 0),
    duration: readFiniteNumber(record.duration),
    resolution: readOptionalText(record.resolution),
    aspectRatio: readOptionalText(record.aspectRatio),
    mode: readOptionalText(record.mode),
  };
}

function readJobError(value: unknown): JobDto['error'] {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.code !== 'string' || record.code.length === 0) return null;
  return { code: record.code as JobErrorCode, message: readOptionalText(record.message) };
}

/**
 * One job. A status the Studio does not know would be drawn as a wrong phase and polled
 * forever, so it is a protocol fault; an unknown `phase` simply degrades to `null`.
 */
export function normalizeJob(raw: unknown): JobDto {
  const record = asRecord(raw, 'job');
  const status = readOneOf(record.status, JOB_STATUSES);
  if (status === null) throw protocolShapeError('job');
  const createdAt = readNonNegative(record.createdAt, 0);
  const asset = record.asset === null || record.asset === undefined ? null : record.asset;
  return {
    id: readIdentifier(record.id, 'job'),
    capability: readOptionalText(record.capability) ?? 'ai_video',
    status,
    phase: readOneOf(record.phase, JOB_PHASES),
    model: readOptionalText(record.model),
    params: readJobParams(record.params),
    error: readJobError(record.error),
    asset: asset === null ? null : normalizeAsset(asset),
    createdAt,
    updatedAt: readNonNegative(record.updatedAt, createdAt),
    finishedAt: readFiniteNumber(record.finishedAt),
    deadlineAt: readNonNegative(record.deadlineAt, 0),
  };
}

/** `{job}` of a submission or a status read. */
export function normalizeJobEnvelope(raw: unknown): JobDto {
  return normalizeJob(asRecord(raw, 'job').job);
}

/** `{job, upstreamStillRunning, notice}` of a cancellation. */
export function normalizeCancelResult(raw: unknown): JobCancelResult {
  const record = asRecord(raw, 'cancellation');
  return {
    job: normalizeJob(record.job),
    upstreamStillRunning: record.upstreamStillRunning !== false,
    notice: readOptionalText(record.notice),
  };
}

function readImageErrors(value: unknown): ImageGenerationResult['errors'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object') return [];
    const { code, message } = entry as Record<string, unknown>;
    if (typeof code !== 'string') return [];
    return [{ code, message: typeof message === 'string' ? message : '' }];
  });
}

/** `{assets, failed, errors?, model, latencyMs}` of an image batch. */
export function normalizeImageResult(raw: unknown): ImageGenerationResult {
  const record = asRecord(raw, 'image result');
  const assets = Array.isArray(record.assets) ? record.assets.map(normalizeAsset) : [];
  return {
    assets,
    failed: Math.trunc(readNonNegative(record.failed, 0)),
    errors: readImageErrors(record.errors),
    model: readOptionalText(record.model),
    latencyMs: readNonNegative(record.latencyMs, 0),
  };
}

/** `{asset, voice, durationMs}` of a synthesis with `response: 'url'`. */
export function normalizeSpeechResult(raw: unknown): SpeechResult {
  const record = asRecord(raw, 'speech result');
  return {
    asset: normalizeAsset(record.asset),
    voice: readOptionalText(record.voice),
    durationMs: readFiniteNumber(record.durationMs),
  };
}

/** `{asset}` of a saved search result. */
export function normalizeIngestResult(raw: unknown): AssetDto {
  return normalizeAsset(asRecord(raw, 'saved asset').asset);
}

function readTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

function readAuthor(value: unknown): { name: string | null; url: string | null } {
  if (value === null || typeof value !== 'object') return { name: null, url: null };
  const record = value as Record<string, unknown>;
  return { name: readOptionalText(record.name), url: readOptionalText(record.url) };
}

function normalizeSearchItem(raw: unknown): SearchItemDto | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const isKeyable = typeof record.id === 'string' || typeof record.id === 'number';
  const id = isKeyable ? String(record.id) : '';
  if (id.length === 0) return null;
  const author = readAuthor(record.author);
  return {
    id,
    title: readOptionalText(record.name),
    description: readOptionalText(record.description),
    width: readFiniteNumber(record.width),
    height: readFiniteNumber(record.height),
    durationMs: readFiniteNumber(record.durationMs),
    color: readOptionalText(record.color),
    thumbUrl: readOptionalText(record.thumbUrl),
    previewUrl: readOptionalText(record.previewUrl),
    downloadUrl: readOptionalText(record.downloadUrl),
    authorName: author.name,
    authorUrl: author.url,
    pageUrl: readOptionalText(record.pageUrl),
    downloadLocation: readOptionalText(record.downloadLocation),
    tags: readTextList(record.tags),
    license: readOptionalText(record.license),
    waveformUrl: readOptionalText(record.waveformUrl),
  };
}

/**
 * `{items, total, hasMore, nextCursor, attribution}` of one catalogue page.
 *
 * An entry without an id cannot be keyed or saved, so it is dropped rather than failing the
 * whole page.
 */
export function normalizeSearchPage(raw: unknown): SearchPageDto {
  const record = asRecord(raw, 'search page');
  const items = Array.isArray(record.items) ? record.items : [];
  const nextCursor = readOptionalText(record.nextCursor);
  return {
    items: items.flatMap((entry) => {
      const item = normalizeSearchItem(entry);
      return item === null ? [] : [item];
    }),
    total: Math.trunc(readNonNegative(record.total, 0)),
    hasMore: record.hasMore === true && nextCursor !== null,
    nextCursor,
    attribution: readAttribution(record.attribution),
  };
}

function normalizeQuota(raw: unknown, id: CapabilityId): CapabilityQuotaDto {
  const record = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const dailyLimit = Math.trunc(readNonNegative(record.dailyLimit, 0));
  const remaining = readFiniteNumber(record.remaining);
  return {
    unit: readOneOf(record.unit, ['image', 'video', 'thousand_chars', 'search']) ??
      DEFAULT_QUOTA_UNIT[id],
    dailyLimit,
    used: Math.trunc(readNonNegative(record.used, 0)),
    remaining: dailyLimit === 0 || remaining === null ? null : Math.max(0, remaining),
    resetsAt: readNonNegative(record.resetsAt, 0),
  };
}

function readLabel(value: unknown, id: string): { en: string; zh: string } {
  const record =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    en: readOptionalText(record.en) ?? id,
    zh: readOptionalText(record.zh) ?? readOptionalText(record.en) ?? id,
  };
}

/**
 * One capability row of `GET /api/v1/capabilities`; `null` for an id this console does not
 * know, so a seventh capability added on the server cannot break the Studio.
 */
export function normalizeCapability(raw: unknown): CapabilityClientDto | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const id = readOneOf(record.id, CAPABILITY_IDS);
  if (id === null) return null;
  const available = record.available === true;
  const limits =
    record.limits !== null && typeof record.limits === 'object' && !Array.isArray(record.limits)
      ? (record.limits as Record<string, unknown>)
      : {};
  return {
    id,
    kind: readOneOf(record.kind, CAPABILITY_KINDS) ?? DEFAULT_KIND[id],
    label: readLabel(record.label, id),
    enabled: record.enabled !== false,
    available,
    unavailableReason: available
      ? null
      : (readOneOf(record.unavailableReason, UNAVAILABLE_REASONS) ?? 'capability_not_configured'),
    limits,
    quota: normalizeQuota(record.quota, id),
  };
}
