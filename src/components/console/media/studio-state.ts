/**
 * The Studio's pure state helpers: quota math, job phases and elapsed time, the expiry
 * countdown, link safety, voice grouping and the small list utilities the tabs share.
 *
 * Everything here takes the clock as an argument and returns plain data, so the rules a
 * member can see (a red meter, a greyed submit button, "expires in 3 d") are asserted without
 * rendering anything.
 */

import type {
  AssetDto,
  CapabilityClientDto,
  CapabilityId,
  CapabilityQuotaDto,
  JobDto,
  JobPhase,
  JobStatus,
} from '@/components/console/capability-types';
import type { IngestRequest, SearchItemDto, SearchKind } from '@/components/console/api';
import type { VoiceView } from '@/components/console/media/studio-limits';
import type { Locale } from '@/i18n/types';

export type StudioTab = 'image' | 'video' | 'voice' | 'search' | 'library';

/** Tab order, left to right. */
export const STUDIO_TABS: readonly StudioTab[] = ['image', 'video', 'voice', 'search', 'library'];

export const SEARCH_KINDS: readonly SearchKind[] = ['images', 'videos', 'sounds'];

/** The capability that serves each search kind. */
export const SEARCH_CAPABILITY: Readonly<Record<SearchKind, CapabilityId>> = {
  images: 'image_search',
  videos: 'video_search',
  sounds: 'audio_search',
};

/** The capability behind each generation tab (search and library have several or none). */
export const TAB_CAPABILITY: Readonly<Partial<Record<StudioTab, CapabilityId>>> = {
  image: 'ai_image',
  video: 'ai_video',
  voice: 'tts',
};

/** Where a library asset can be sent: the image reference, or a video's first or last frame. */
export type HandoffTarget = 'imageReference' | 'firstFrame' | 'lastFrame';

/**
 * A hand-off waiting for its tab. `nonce` changes with every request, so choosing the same
 * asset twice still fills the form twice.
 */
export interface Handoff {
  nonce: number;
  target: HandoffTarget;
  /** The asset's same-origin URL; it becomes the form value as is. */
  url: string;
}

/** The tab a hand-off lands in. */
export const HANDOFF_TAB: Readonly<Record<HandoffTarget, StudioTab>> = {
  imageReference: 'image',
  firstFrame: 'video',
  lastFrame: 'video',
};

/** The capability with this id, or `undefined` while the list is loading or lacks it. */
export function findCapability(
  capabilities: readonly CapabilityClientDto[],
  id: CapabilityId,
): CapabilityClientDto | undefined {
  return capabilities.find((capability) => capability.id === id);
}

/* ------------------------------------------------------------------ *
 * Quota
 * ------------------------------------------------------------------ */

export type QuotaTone = 'ok' | 'warning' | 'exhausted' | 'unlimited';

export interface QuotaView {
  used: number;
  /** `null` = unlimited. */
  limit: number | null;
  remaining: number | null;
  /** Used share of the limit, 0 to 1; `0` when unlimited. */
  ratio: number;
  tone: QuotaTone;
  isExhausted: boolean;
}

/** A meter turns amber from this used share on. */
const WARNING_RATIO = 0.8;

/** What the meter shows for one capability's quota today. */
export function describeQuota(quota: CapabilityQuotaDto): QuotaView {
  if (quota.dailyLimit <= 0) {
    return {
      used: quota.used,
      limit: null,
      remaining: null,
      ratio: 0,
      tone: 'unlimited',
      isExhausted: false,
    };
  }
  const remaining = Math.max(0, quota.remaining ?? quota.dailyLimit - quota.used);
  const ratio = Math.min(1, quota.used / quota.dailyLimit);
  const isExhausted = remaining === 0;
  const tone: QuotaTone = isExhausted ? 'exhausted' : ratio >= WARNING_RATIO ? 'warning' : 'ok';
  return { used: quota.used, limit: quota.dailyLimit, remaining, ratio, tone, isExhausted };
}

/**
 * The wall-clock time (24 h, `08:00`) at which the quota window ends, in the viewer's own time
 * zone. The window is a UTC day, which means nothing to a member in Shanghai, so the screen
 * says when *their* clock reaches it. `timeZone` is injectable so the rule is testable.
 *
 * @returns `null` for an instant that is not set (`0`, negative or not a number).
 */
export function formatResetTime(
  resetsAt: number,
  locale: Locale,
  timeZone?: string,
): string | null {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return null;
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(resetsAt);
}

/** Why a submit is blocked before it is sent: nothing left, or less left than it would cost. */
export type QuotaBlock = 'exhausted' | 'insufficient' | null;

/** Whether `cost` units can still be spent today. */
export function quotaBlock(quota: CapabilityQuotaDto, cost: number): QuotaBlock {
  const view = describeQuota(quota);
  if (view.limit === null || view.remaining === null) return null;
  if (view.isExhausted) return 'exhausted';
  return cost > view.remaining ? 'insufficient' : null;
}

/* ------------------------------------------------------------------ *
 * Jobs
 * ------------------------------------------------------------------ */

/** The four steps of the phase bar, in order. */
export const JOB_PHASE_ORDER: readonly JobPhase[] = [
  'queued',
  'generating',
  'downloading',
  'ready',
];

/** A job in one of these will never change again. */
export const TERMINAL_STATUSES: readonly JobStatus[] = [
  'succeeded',
  'failed',
  'expired',
  'cancelled',
];

/** True for a status the job cannot leave: polling stops and cancel is gone. */
export function isTerminalStatus(status: JobStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** True while the job is queued or running. */
export function isActiveJob(job: JobDto): boolean {
  return !isTerminalStatus(job.status);
}

/** The phase to draw: the server's own, or the one the status implies. */
export function resolvePhase(job: JobDto): JobPhase | null {
  if (job.status === 'succeeded') return 'ready';
  if (job.phase !== null) return job.phase;
  if (job.status === 'queued') return 'queued';
  if (job.status === 'running') return 'generating';
  return null;
}

export type StepState = 'done' | 'current' | 'pending' | 'stopped';

export interface PhaseStep {
  phase: JobPhase;
  state: StepState;
}

function stepState(index: number, reached: number, job: JobDto): StepState {
  if (job.status === 'succeeded') return 'done';
  if (reached < 0) return 'pending';
  if (index < reached) return 'done';
  if (index > reached) return 'pending';
  return isTerminalStatus(job.status) ? 'stopped' : 'current';
}

/** The phase bar's four steps, with the one the job is on (or stopped at) marked. */
export function phaseSteps(job: JobDto): PhaseStep[] {
  const phase = resolvePhase(job);
  const reached = phase === null ? -1 : JOB_PHASE_ORDER.indexOf(phase);
  return JOB_PHASE_ORDER.map((entry, index) => ({
    phase: entry,
    state: stepState(index, reached, job),
  }));
}

/** The jobs with the deleted asset taken off the job that produced it; the job itself stays. */
export function detachAssetFromJobs(jobs: readonly JobDto[], assetId: string): JobDto[] {
  return jobs.map((job) => (job.asset?.id === assetId ? { ...job, asset: null } : job));
}

/** Milliseconds the job has been (or was) running; clamped so a clock skew never shows `-3 s`. */
export function jobElapsedMs(job: JobDto, now: number): number {
  const end = job.finishedAt ?? now;
  return Math.max(0, end - job.createdAt);
}

/** `m:ss`, or `h:mm:ss` from an hour on. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pair = (value: number): string => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pair(minutes)}:${pair(seconds)}` : `${minutes}:${pair(seconds)}`;
}

/* ------------------------------------------------------------------ *
 * Assets
 * ------------------------------------------------------------------ */

export type ExpiryKind = 'never' | 'days' | 'hours' | 'minutes' | 'soon' | 'expired';

export interface ExpiryView {
  kind: ExpiryKind;
  value: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The countdown to an asset's removal. */
export function describeExpiry(expiresAt: number | null, now: number): ExpiryView {
  if (expiresAt === null) return { kind: 'never', value: 0 };
  const left = expiresAt - now;
  if (left <= 0) return { kind: 'expired', value: 0 };
  if (left >= DAY_MS) return { kind: 'days', value: Math.floor(left / DAY_MS) };
  if (left >= HOUR_MS) return { kind: 'hours', value: Math.floor(left / HOUR_MS) };
  if (left >= MINUTE_MS) return { kind: 'minutes', value: Math.floor(left / MINUTE_MS) };
  return { kind: 'soon', value: 0 };
}

/** True when the asset is within a day of removal, so the countdown is worth a warning tone. */
export function isExpiringSoon(expiresAt: number | null, now: number): boolean {
  if (expiresAt === null) return false;
  return expiresAt - now < DAY_MS;
}

/** File size as `1.4 MB`; locale-free so the server render and the browser agree. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const text = exponent === 0 || value >= 10 ? String(Math.round(value)) : value.toFixed(1);
  return `${text} ${units[exponent]}`;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
};

const KIND_EXTENSIONS: Readonly<Record<AssetDto['kind'], string>> = {
  image: 'png',
  video: 'mp4',
  audio: 'mp3',
};

/** A file name for the `download` attribute: the title when there is one, else the id. */
export function assetFileName(asset: AssetDto): string {
  const extension = EXTENSIONS[asset.mime] ?? KIND_EXTENSIONS[asset.kind];
  const base = (asset.title ?? '').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '');
  return `${(base.length > 0 ? base : asset.id).slice(0, 80)}.${extension}`;
}

/** The absolute link of a same-origin asset path, for the clipboard. */
export function absoluteAssetUrl(url: string, origin: string): string {
  return url.startsWith('/') && origin.length > 0 ? `${origin}${url}` : url;
}

/**
 * `value` when it is an `http` or `https` link, else `null`. Every link that came from outside
 * (a catalogue entry's page, the credit line) goes through this before it is rendered as an
 * `href` or an `src`: `javascript:` and `data:` must never reach the DOM (RV-12).
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? text : null;
  } catch {
    return null;
  }
}

/** Append a page to a list, dropping entries already present (a keyset page may repeat one). */
export function mergeById<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map((entry) => entry.id));
  const merged = [...existing];
  for (const entry of incoming) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged;
}

/**
 * Where the asset with `id` sits in `assets` right now, or `null` when it is not chosen or no
 * longer listed. A viewer keeps the id, not a position, so a list that grows or shrinks under it
 * can close it but can never make it show another asset.
 */
export function indexOfAsset(assets: readonly { id: string }[], id: string | null): number | null {
  if (id === null) return null;
  const index = assets.findIndex((asset) => asset.id === id);
  return index < 0 ? null : index;
}

/* ------------------------------------------------------------------ *
 * Voices
 * ------------------------------------------------------------------ */

export interface VoiceGroup {
  key: string;
  language: string;
  category: string;
  voices: VoiceView[];
}

function matchesVoiceQuery(voice: VoiceView, needle: string): boolean {
  if (needle.length === 0) return true;
  return [voice.label, voice.id, voice.category].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/**
 * Voices filtered by a search text and grouped by language, then category, in the order the
 * limits list them (a stable order keeps the select from jumping while someone types).
 */
export function groupVoices(voices: readonly VoiceView[], query: string): VoiceGroup[] {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, VoiceGroup>();
  for (const voice of voices) {
    if (!matchesVoiceQuery(voice, needle)) continue;
    const key = `${voice.language}|${voice.category}`;
    const group = groups.get(key) ?? {
      key,
      language: voice.language,
      category: voice.category,
      voices: [],
    };
    group.voices.push(voice);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/* ------------------------------------------------------------------ *
 * Catalogue results
 * ------------------------------------------------------------------ */

const CREDIT_TEXT_MAX = 200;

/** The credit line stored with a saved result: what it is called and who made it. */
export function creditLineOf(item: SearchItemDto): string {
  const parts = [item.title, item.authorName].filter(
    (part): part is string => typeof part === 'string' && part.length > 0,
  );
  return parts.join(' - ').slice(0, CREDIT_TEXT_MAX);
}

/**
 * The body of "save to my assets" for one catalogue entry, or `null` when the entry has no
 * downloadable link. The credit link is added only when it is a safe `http(s)` URL; the server
 * rejects anything else with a 400, which would fail a save over a credit line.
 */
export function ingestRequestFor(
  item: SearchItemDto,
  pageCreditUrl: string | null,
): IngestRequest | null {
  const sourceUrl = safeHttpUrl(item.downloadUrl);
  if (sourceUrl === null) return null;
  const request: IngestRequest = { sourceUrl };
  const text = creditLineOf(item);
  const url = safeHttpUrl(item.pageUrl) ?? safeHttpUrl(pageCreditUrl);
  if (text.length > 0 || url !== null) {
    request.attribution = {
      ...(text.length > 0 ? { text } : {}),
      ...(url !== null ? { url } : {}),
    };
  }
  const location = safeHttpUrl(item.downloadLocation);
  if (location !== null) request.downloadLocation = location;
  return request;
}

/** Width over height of a catalogue entry, or `null` when either is unknown. */
export function itemAspectRatio(item: SearchItemDto): number | null {
  if (item.width === null || item.height === null) return null;
  return item.width > 0 && item.height > 0 ? item.width / item.height : null;
}

/** What the three generation tabs (image, video, voice) receive from the Studio. */
export interface GenerationTabProps {
  capability: CapabilityClientDto | undefined;
  /** Refresh the quota counters after a request spent (or gave back) units. */
  onSpent: () => void;
  /** A library asset waiting to fill a form field. */
  handoff: Handoff | null;
  onHandoff: (target: HandoffTarget, asset: AssetDto) => void;
}
