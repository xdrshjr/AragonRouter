import type {
  CredentialProbeResult,
  CredentialPublic,
  CredentialSummary,
  PoolHealth,
  PoolLevel,
  ProviderPublic,
} from '@/components/console/types';
import { formatLatency, formatRelativeTime } from '@/components/console/format';

/**
 * Presentation rules for a pool key: which words, tone and glyph a state gets.
 *
 * Pure on purpose (the clock is a parameter), so the table, the summary tiles and the unit
 * tests read the same answer. State is carried three ways - the word, the glyph and the
 * tone - so nothing depends on colour alone.
 */

export type CredentialTone = 'success' | 'neutral' | 'warning' | 'danger';

/** Glyph keys; the components map them to icons so this module stays free of React. */
export type CredentialGlyph = 'check' | 'dash' | 'clock' | 'alert' | 'ban' | 'pause';

export interface CredentialStatusView {
  label: string;
  tone: CredentialTone;
  glyph: CredentialGlyph;
  /** Tooltip / screen-reader sentence; the redacted `lastError` when there is one. */
  detail: string | null;
}

export const EMPTY_CREDENTIAL_SUMMARY: CredentialSummary = {
  total: 0,
  enabled: 0,
  available: 0,
  cooling: 0,
  attention: 0,
  disabled: 0,
};

/** HTTP answers that mean "this provider does not offer /v1/models", not "bad key". */
const UNVERIFIABLE_STATUSES: readonly number[] = [404, 405, 501];

/** `45s`, `2m`, `1h 5m`; `null` when the moment has passed or is not a date. */
export function formatCooldownRemaining(
  cooldownUntil: string | null,
  now: number,
): string | null {
  if (cooldownUntil === null) return null;
  const until = Date.parse(cooldownUntil);
  if (!Number.isFinite(until) || until <= now) return null;
  const seconds = Math.max(1, Math.ceil((until - now) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/**
 * True when the key's last check could not verify it.
 *
 * The gateway keeps `health` untouched for such a probe (nothing was learned) and records
 * only the HTTP status, so a 404 / 405 / 501 `lastStatus` on a key that is not marked
 * invalid or exhausted is the persisted trace of an inconclusive check.
 */
export function isInconclusiveCheck(
  credential: Pick<CredentialPublic, 'health' | 'lastStatus'>,
  latest?: Pick<CredentialProbeResult, 'inconclusive'> | null,
): boolean {
  if (latest) return latest.inconclusive;
  if (credential.lastStatus === null) return false;
  if (!UNVERIFIABLE_STATUSES.includes(credential.lastStatus)) return false;
  return credential.health !== 'invalid' && credential.health !== 'exhausted';
}

function describeInvalid(credential: CredentialPublic): string {
  const status = credential.lastStatus;
  return status === 401 || status === 403 ? `Invalid (${status})` : 'Invalid';
}

/** How far the last check actually got: a real call, connectivity only, or nothing. */
export type ProbeCoverage = 'verified' | 'connectivity' | 'unknown';

/**
 * Whether the key's credit was really exercised.
 *
 * `GET /v1/models` answers for a key with an empty balance, so "the last check passed"
 * says nothing about credit. This reads the leg the server says decided the verdict: only
 * a deciding `inference` leg means the real call actually ran - it may have answered, or it
 * may have come back with a 402, which is the whole point. An older server sends no legs at
 * all, which reads as `connectivity`: honest, because that server never made the call.
 */
export function describeProbeCoverage(
  latest: Pick<CredentialProbeResult, 'decidedBy' | 'legs'> | null | undefined,
): ProbeCoverage {
  if (!latest) return 'unknown';
  const called = latest.legs.some((leg) => leg.name === 'inference' && leg.attempted);
  if (!called) return 'connectivity';
  return latest.decidedBy === 'inference' ? 'verified' : 'unknown';
}

/** The single status a row shows. A switched-off key reads `Disabled` whatever it last did. */
export function describeCredentialStatus(
  credential: CredentialPublic,
  now: number,
): CredentialStatusView {
  const detail = credential.lastError;
  if (!credential.enabled) return { label: 'Disabled', tone: 'neutral', glyph: 'pause', detail };
  if (credential.availability === 'expired') {
    return { label: 'Expired', tone: 'danger', glyph: 'clock', detail };
  }
  switch (credential.health) {
    case 'ok':
      return { label: 'Healthy', tone: 'success', glyph: 'check', detail };
    case 'rate_limited': {
      const wait = formatCooldownRemaining(credential.cooldownUntil, now);
      const label = wait ? `Rate limited · resumes in ${wait}` : 'Rate limited';
      return { label, tone: 'warning', glyph: 'clock', detail };
    }
    case 'invalid':
      return { label: describeInvalid(credential), tone: 'danger', glyph: 'ban', detail };
    case 'exhausted':
      return { label: 'Quota exhausted', tone: 'danger', glyph: 'ban', detail };
    case 'error':
      return { label: 'Error', tone: 'warning', glyph: 'alert', detail };
    default:
      return { label: 'Untested', tone: 'neutral', glyph: 'dash', detail };
  }
}

/** Retry hint for a cooling key whose label does not already carry one (invalid, error). */
export function describeCooldownNote(credential: CredentialPublic, now: number): string | null {
  if (!credential.enabled || credential.health === 'rate_limited') return null;
  const wait = formatCooldownRemaining(credential.cooldownUntil, now);
  return wait === null ? null : `tried last for ${wait}`;
}

/** `3 min ago · 182 ms`, or `Never tested`. */
export function describeLastCheck(credential: CredentialPublic, now: number): string {
  if (credential.lastCheckedAt === null) return 'Never tested';
  const when = formatRelativeTime(credential.lastCheckedAt, now);
  const latency = credential.lastCheckLatencyMs;
  return latency === null ? when : `${when} · ${formatLatency(latency)}`;
}

export interface CredentialTrafficView {
  /** `120 ok / 3 failed`. */
  counts: string;
  /** `last used 4 min ago`, or `never used`. */
  lastUsed: string;
}

export function describeTraffic(credential: CredentialPublic, now: number): CredentialTrafficView {
  const lastUsed =
    credential.lastUsedAt === null
      ? 'never used'
      : `last used ${formatRelativeTime(credential.lastUsedAt, now)}`;
  return { counts: `${credential.successCount} ok / ${credential.failureCount} failed`, lastUsed };
}

/** `Problems` filter semantics, applied locally to a key we already hold. */
export function isProblemCredential(credential: CredentialPublic): boolean {
  return (
    credential.health === 'invalid' ||
    credential.health === 'exhausted' ||
    credential.health === 'rate_limited' ||
    credential.health === 'error'
  );
}

/**
 * Whether coming back to the page means the list has to be read again.
 *
 * A bfcache restoration (`pageshow` with `persisted`) hands back the DOM as it was, so it
 * always re-reads. Otherwise only a write since the last read can have made the screen
 * stale; switching tabs back and forth on an untouched page sends no request at all.
 */
export function shouldRereadOnReturn(input: {
  lastReadAt: number;
  lastWriteAt: number;
  persisted: boolean;
}): boolean {
  if (input.persisted) return true;
  return input.lastWriteAt > input.lastReadAt;
}

/** Summary of a provider row; a server without the pool reads as an empty pool. */
export function readPoolSummary(provider: Pick<ProviderPublic, 'credentials'>): CredentialSummary {
  return provider.credentials ?? EMPTY_CREDENTIAL_SUMMARY;
}

/**
 * `9 / 12 available`, `No keys`. With `usable` (the pool health's count, which also drops
 * invalid / exhausted / expired keys) it reads `7 / 12 usable`: `available` only subtracts
 * cooling keys, so a pool of dead keys would otherwise say `5 / 5 available` next to a red
 * "Pool low" badge.
 */
export function describePoolAvailability(summary: CredentialSummary, usable?: number): string {
  if (summary.total === 0) return 'No keys';
  if (usable !== undefined) return `${usable} / ${summary.enabled} usable`;
  return `${summary.available} / ${summary.total} available`;
}

export type PoolSegmentKey = 'available' | 'cooling' | 'attention' | 'disabled';

export interface PoolSegment {
  key: PoolSegmentKey;
  label: string;
  count: number;
}

/**
 * The four slices of the mini stacked bar, with the counts the API reports.
 *
 * `attention` overlaps the other slices (an invalid key may be cooling or already
 * retry-eligible), so the slices are drawn in proportion to their own sum rather than to
 * the pool size; the exact figures stay in the text next to the bar.
 */
export function poolSegments(summary: CredentialSummary): PoolSegment[] {
  return [
    { key: 'available', label: 'available', count: summary.available },
    { key: 'cooling', label: 'cooling down', count: summary.cooling },
    { key: 'attention', label: 'need attention', count: summary.attention },
    { key: 'disabled', label: 'disabled', count: summary.disabled },
  ];
}

/** Screen-reader sentence for the pool bar: `9 available, 2 cooling down, 1 disabled`. */
export function describePoolSegments(summary: CredentialSummary): string {
  const parts = poolSegments(summary)
    .filter((segment) => segment.count > 0)
    .map((segment) => `${segment.count} ${segment.label}`);
  return parts.length > 0 ? parts.join(', ') : 'no keys';
}

/**
 * The row as it will look once the gateway confirms an enable / disable.
 *
 * Used for the optimistic switch: availability is re-derived the way the server derives it
 * (switched off, still cooling, or available) so the status cell never disagrees with the
 * toggle for the moment before the answer arrives.
 */
export function withEnabled(
  credential: CredentialPublic,
  enabled: boolean,
  now: number,
): CredentialPublic {
  if (!enabled) return { ...credential, enabled, availability: 'disabled' };
  if (credential.expiry === 'expired') return { ...credential, enabled, availability: 'expired' };
  const until =
    credential.cooldownUntil === null ? Number.NaN : Date.parse(credential.cooldownUntil);
  return { ...credential, enabled, availability: until > now ? 'cooling' : 'available' };
}

export interface LogCredentialView {
  kind: 'none' | 'named' | 'deleted';
  /** The key's label, `Deleted key`, or an em dash when the request used no key. */
  label: string;
  /** First eight characters of the key id for a deleted key; otherwise `null`. */
  shortId: string | null;
}

/**
 * How an administrator log row names the key that served it.
 *
 * `credentialLabel` is joined from the pool at read time, so a `null` label next to a set
 * `credentialId` means the key was deleted after the request: it is shown as "Deleted key"
 * with a short id rather than hidden, so a spike on a removed key stays traceable.
 */
export function describeLogCredential(row: {
  credentialId?: string | null;
  credentialLabel?: string | null;
}): LogCredentialView {
  const id = row.credentialId ?? null;
  if (id === null || id.length === 0) return { kind: 'none', label: '—', shortId: null };
  const label = row.credentialLabel ?? null;
  if (label !== null && label.length > 0) return { kind: 'named', label, shortId: null };
  return { kind: 'deleted', label: 'Deleted key', shortId: id.slice(0, 8) };
}

/** Where a provider's keys are managed. */
export function keysPageHref(providerId: string): string {
  return `/console/providers/${encodeURIComponent(providerId)}`;
}

/** A provider created without a key cannot serve yet, so the console sends the operator on. */
export function needsFirstKey(payload: { apiKey?: string }): boolean {
  return payload.apiKey === undefined || payload.apiKey.trim().length === 0;
}

/* ---------------------------------------------------------------- expiry --- */

export interface ExpiryView {
  label: string;
  tone: CredentialTone;
  /** Absolute moment for a tooltip (UTC); `null` when there is no expiry. */
  title: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** `Expires in 3 days`, `Expires today`, `Expired 2 d ago`, or `No expiry`. */
export function describeExpiry(
  credential: Pick<CredentialPublic, 'expiresAt' | 'expiry'>,
  now: number,
): ExpiryView {
  if (credential.expiresAt === null || credential.expiry === 'none') {
    return { label: 'No expiry', tone: 'neutral', title: null };
  }
  const at = Date.parse(credential.expiresAt);
  const title = Number.isFinite(at) ? `${new Date(at).toISOString()} (UTC)` : null;
  if (credential.expiry === 'expired') {
    const label = `Expired ${formatRelativeTime(credential.expiresAt, now)}`;
    return { label, tone: 'danger', title };
  }
  const days = Math.max(0, Math.floor((at - now) / DAY_MS));
  const label = days === 0 ? 'Expires today' : `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
  return { label, tone: credential.expiry === 'soon' ? 'warning' : 'neutral', title };
}

/** `YYYY-MM-DD` of an ISO moment (UTC), for a date input; `''` when there is none. */
export function expiryInputValue(expiresAt: string | null): string {
  if (expiresAt === null) return '';
  const at = Date.parse(expiresAt);
  return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : '';
}

/* ------------------------------------------------------------- pool health --- */

/** Provider's pool health; a server without it is read from the summary (no alerts). */
export function readPoolHealth(
  provider: Pick<ProviderPublic, 'pool' | 'credentials'>,
): PoolHealth {
  if (provider.pool) return provider.pool;
  const summary = readPoolSummary(provider);
  return {
    total: summary.total,
    enabled: summary.enabled,
    usable: summary.available,
    cooling: summary.cooling,
    attention: summary.attention,
    expiring: 0,
    expired: 0,
    level: summary.enabled === 0 ? 'empty' : 'ok',
  };
}

export interface PoolBadgeView {
  level: Extract<PoolLevel, 'low' | 'depleted'>;
  label: string;
  tone: CredentialTone;
}

/**
 * The warning badge of a provider row. Only an enabled provider whose pool is low or
 * depleted gets one: a switched-off provider is quiet on purpose, and `empty` is a
 * to-do the row already shows as "No keys".
 */
export function poolBadge(
  provider: Pick<ProviderPublic, 'enabled' | 'pool' | 'credentials'>,
): PoolBadgeView | null {
  if (!provider.enabled) return null;
  const { level } = readPoolHealth(provider);
  if (level === 'depleted') return { level, label: 'Pool depleted', tone: 'danger' };
  if (level === 'low') return { level, label: 'Pool low', tone: 'warning' };
  return null;
}

/** Share of requests that needed a second key, as `3.2%` (`0%` when none). */
export function formatFailoverRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0%';
  const percent = rate * 100;
  return percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`;
}
