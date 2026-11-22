/**
 * The access verdict that runs before any upstream is touched (spec §5.4).
 *
 * The order is fixed because the quota reservation is the only step that writes, and it must
 * come last so that a refused request consumes nothing:
 *
 *   1. the capability is switched on          -> `capability_disabled`
 *   2. the caller's tier is granted           -> `tier_denied` (the one refusal that is audited)
 *   3. readiness is `ready` or `degraded`     -> `not_configured`
 *   4. a concurrency slot is free             -> `too_many_inflight` / `too_many_jobs`
 *   5. the daily quota can be reserved        -> `quota_exceeded`
 *
 * A slot taken at step 4 is given back inside this module when step 5 refuses (RV-26), so a
 * caller whose quota is spent cannot leak slots by being refused.
 */

import { queryOne } from '@/lib/db';
import { getMediaMaxInflightPerCaller, getMediaMaxLiveJobsPerCaller } from '@/lib/env';
import { DEFAULT_USER_TIER } from '@/lib/types';
import { getCapability, isCapabilityAllowedForTier } from './catalog';
import { MEDIA_ERROR_STATUS, MediaError } from './errors';
import { logMediaRequest } from './logging';
import {
  quotaScopeOf,
  reserveQuota,
  resolveDailyLimit,
  secondsUntilQuotaReset,
  type QuotaReservation,
} from './quota';
import { computeReadiness } from './readiness';
import { getCapabilityDefinition } from './registry';
import {
  LIVE_JOB_STATUSES,
  type CapabilityId,
  type CapabilityKind,
  type DenialReason,
  type MediaCaller,
  type MediaErrorCode,
  type ReadinessState,
} from './types';

/** HTTP answer of a refusal. `quota_exceeded` has no fixed retry: it is the time to midnight. */
export interface DenialSpec {
  status: number;
  code: MediaErrorCode;
  retryAfterSeconds?: number;
}

function denialSpec(code: MediaErrorCode, retryAfterSeconds?: number): DenialSpec {
  const status = MEDIA_ERROR_STATUS[code];
  return retryAfterSeconds === undefined ? { status, code } : { status, code, retryAfterSeconds };
}

/**
 * The one table every media route answers a refusal from (lesson L-3: five hand-written
 * maps once turned "the gateway is not configured" into a 403). Exhaustive on purpose.
 */
export const DENIAL_SPECS: Record<DenialReason, DenialSpec> = {
  capability_disabled: denialSpec('capability_disabled'),
  tier_denied: denialSpec('tier_denied'),
  not_configured: denialSpec('capability_not_configured'),
  too_many_inflight: denialSpec('too_many_inflight', 2),
  too_many_jobs: denialSpec('too_many_jobs', 5),
  quota_exceeded: denialSpec('quota_exceeded'),
};

/**
 * Status, error code and `Retry-After` of a refusal. `retryAfterSeconds` is the verdict's own
 * value, which wins over the table's (only `quota_exceeded` carries one that varies).
 */
export function mediaDenial(reason: DenialReason, retryAfterSeconds?: number): DenialSpec {
  const spec = DENIAL_SPECS[reason];
  return denialSpec(spec.code, retryAfterSeconds ?? spec.retryAfterSeconds);
}

/** The outcome of {@link authorizeCapabilityAccess}: admitted with what it holds, or refused. */
export type AccessVerdict =
  | {
      ok: true;
      /**
       * Hand the concurrency slot back. Idempotent. A TTS stream calls it when the stream
       * ends or is cancelled, not when the `Response` is returned. For `ai_video` the slot
       * is the "being submitted" mark (RV-6): release it as soon as the job row is written
       * or the submission failed.
       */
      release: () => void;
      /**
       * `null` for an administrator (exempt). Hand quota back through `Admission.refund`, not
       * by passing this to `releaseQuota`: the admission keeps the count the log row records.
       */
      reservation: QuotaReservation | null;
    }
  | { ok: false; reason: DenialReason; retryAfterSeconds?: number };

/** Arguments of {@link authorizeCapabilityAccess} besides the caller and the capability. */
export interface AccessOptions {
  /** Quota units this call counts, from `quotaUnitsFor`. */
  units: number;
  now?: number;
  /** Request path for the audit row of a tier refusal; defaults to the capability's endpoint. */
  path?: string;
  /**
   * Take the concurrency slot of this kind instead of the capability's own. Saving a search
   * result downloads and stores a file the way a generation does, so it shares that budget.
   */
  slot?: CapabilityKind;
}

/** Endpoint a tier-denied audit row is filed under when the route did not say. */
const AUDIT_PATHS: Record<CapabilityId, string> = {
  ai_image: '/api/v1/media/images/generations',
  ai_video: '/api/v1/media/videos/generations',
  tts: '/api/v1/media/audio/speech',
  image_search: '/api/v1/media/search/images',
  video_search: '/api/v1/media/search/videos',
  audio_search: '/api/v1/media/search/sounds',
};

/** States that let traffic through: a degraded pool still serves (RV-2 observation). */
const SERVING_STATES: ReadonlySet<ReadinessState> = new Set(['ready', 'degraded']);

/* ------------------------------------------------------------------ *
 * In-process concurrency
 * ------------------------------------------------------------------ */

interface ConcurrencyState {
  /** Image / speech calls in flight, by caller key. */
  inflight: Map<string, number>;
  /** Video submissions whose job row is not written yet, by caller key. */
  submitting: Map<string, number>;
}

const STATE_KEY = Symbol.for('aragon-router.media.concurrency');

/** Held on `globalThis` so duplicated bundles share one set of counters. */
function concurrency(): ConcurrencyState {
  const holder = globalThis as unknown as Record<symbol, ConcurrencyState | undefined>;
  let state = holder[STATE_KEY];
  if (!state) {
    state = { inflight: new Map(), submitting: new Map() };
    holder[STATE_KEY] = state;
  }
  return state;
}

/** Test hook: forget every counter. */
export function resetAccessStateForTests(): void {
  const state = concurrency();
  state.inflight.clear();
  state.submitting.clear();
}

/** Add one to a counter and return its idempotent undo. */
function acquire(counters: Map<string, number>, key: string): () => void {
  counters.set(key, (counters.get(key) ?? 0) + 1);
  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    const remaining = (counters.get(key) ?? 1) - 1;
    if (remaining > 0) counters.set(key, remaining);
    else counters.delete(key);
  };
}

/**
 * Count a video submission that has not produced its `media_jobs` row yet.
 *
 * The job row is only written after the upstream's create call returns, which can take up to
 * the provider timeout; until then the database cannot see the submission, so concurrent
 * submissions would all read "no active job" and be admitted together (RV-6).
 * `authorizeCapabilityAccess` already takes this mark for `ai_video`: call this directly only
 * on a path that bypasses it.
 *
 * @returns an idempotent function that ends the mark; call it in a `finally`.
 */
export function beginJobSubmission(caller: Pick<MediaCaller, 'key'>): () => void {
  return acquire(concurrency().submitting, caller.key);
}

type SlotRefusal = 'too_many_inflight' | 'too_many_jobs';
type SlotResult = { granted: true; release: () => void } | { granted: false; reason: SlotRefusal };

const NO_SLOT_NEEDED: SlotResult = { granted: true, release: () => undefined };

function takeInflightSlot(caller: MediaCaller): SlotResult {
  const { inflight } = concurrency();
  if ((inflight.get(caller.key) ?? 0) >= getMediaMaxInflightPerCaller()) {
    return { granted: false, reason: 'too_many_inflight' };
  }
  return { granted: true, release: acquire(inflight, caller.key) };
}

const LIVE_JOB_MARKS = LIVE_JOB_STATUSES.map(() => '?').join(', ');
const LIVE_JOBS_BY_USER_SQL = `SELECT COUNT(*) AS live FROM media_jobs
  WHERE user_id = ? AND status IN (${LIVE_JOB_MARKS})`;
const LIVE_JOBS_BY_KEY_SQL = `SELECT COUNT(*) AS live FROM media_jobs
  WHERE api_key_id = ? AND status IN (${LIVE_JOB_MARKS})`;

/**
 * Queued or running jobs of the caller. Attribution follows `ownsRecord`: an account's jobs
 * by `user_id`, a system-level key (no account) by the key that submitted them.
 */
function countLiveJobs(caller: MediaCaller): number {
  const scope = quotaScopeOf(caller);
  const sql = scope.scopeType === 'user' ? LIVE_JOBS_BY_USER_SQL : LIVE_JOBS_BY_KEY_SQL;
  const row = queryOne<{ live: number }>(sql, [scope.scopeId, ...LIVE_JOB_STATUSES]);
  return Number(row?.live ?? 0);
}

function takeJobSlot(caller: MediaCaller): SlotResult {
  const submitting = concurrency().submitting.get(caller.key) ?? 0;
  if (countLiveJobs(caller) + submitting >= getMediaMaxLiveJobsPerCaller()) {
    return { granted: false, reason: 'too_many_jobs' };
  }
  return { granted: true, release: beginJobSubmission(caller) };
}

/**
 * Which kind of call needs which slot. Plain searches are fast and bounded by the quota; an
 * ingest is a search by capability but downloads a file, so it asks for the `generate` slot
 * (see {@link AccessOptions.slot}).
 */
const SLOT_TAKERS: Record<CapabilityKind, (caller: MediaCaller) => SlotResult> = {
  generate: takeInflightSlot,
  stream: takeInflightSlot,
  async: takeJobSlot,
  search: () => NO_SLOT_NEEDED,
};

/* ------------------------------------------------------------------ *
 * The verdict
 * ------------------------------------------------------------------ */

type Refusal = Extract<AccessVerdict, { ok: false }>;

function refuse(reason: DenialReason, retryAfterSeconds?: number): Refusal {
  const retry = retryAfterSeconds ?? DENIAL_SPECS[reason].retryAfterSeconds;
  if (retry === undefined) return { ok: false, reason };
  return { ok: false, reason, retryAfterSeconds: retry };
}

function isTierDenied(caller: MediaCaller, capabilityId: CapabilityId): boolean {
  if (caller.isUnscoped) return false;
  // A restricted caller without a tier is a malformed caller: judge it as the lowest tier.
  return !isCapabilityAllowedForTier(capabilityId, caller.tier ?? DEFAULT_USER_TIER);
}

/** The audit row of a tier refusal; mirrors what the LLM surface writes for the same case. */
function logTierDenial(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  options: AccessOptions,
): void {
  const spec = DENIAL_SPECS.tier_denied;
  logMediaRequest({
    path: options.path ?? AUDIT_PATHS[capabilityId],
    capability: capabilityId,
    caller,
    status: spec.status,
    latencyMs: 0,
    error: spec.code,
    units: 0,
    now: options.now,
  });
}

/** Steps 1-3: the checks that read but never write (apart from the tier audit row). */
function findGateRefusal(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  options: AccessOptions & { now: number },
): Refusal | null {
  const capability = getCapability(capabilityId);
  if (!capability || Number(capability.enabled) !== 1) return refuse('capability_disabled');
  if (isTierDenied(caller, capabilityId)) {
    logTierDenial(caller, capabilityId, options);
    return refuse('tier_denied');
  }
  const readiness = computeReadiness(capabilityId, options.now);
  return SERVING_STATES.has(readiness.state) ? null : refuse('not_configured');
}

type QuotaStep = { granted: true; reservation: QuotaReservation | null } | { granted: false };

/** Step 5. Administrators are exempt; a system-level key is not (it is not an administrator). */
function reserveCallerQuota(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  options: { units: number; now: number },
): QuotaStep {
  if (caller.isAdmin) return { granted: true, reservation: null };
  const scope = quotaScopeOf(caller);
  const reservation = reserveQuota({
    scope,
    capabilityId,
    units: options.units,
    limit: resolveDailyLimit(scope, capabilityId),
    now: options.now,
  });
  return reservation ? { granted: true, reservation } : { granted: false };
}

/**
 * A capability pass only covers the capabilities named on the card it came with (spec CA 5.9).
 * The stable code is reused (`capability_disabled`, OQ-4): the message tells the two apart.
 *
 * @throws MediaError `capability_disabled` when the pass does not name `capabilityId`.
 */
function assertPassScope(caller: MediaCaller, capabilityId: CapabilityId): void {
  if (caller.via !== 'pass' || caller.passCaps?.includes(capabilityId)) return;
  throw new MediaError(
    'capability_disabled',
    `this pass does not include ${capabilityId}; call GET /api/v1/capabilities`,
  );
}

/**
 * Decide whether a call may start, and take what it needs (a concurrency slot and a quota
 * reservation) in the fixed order of §5.4.
 *
 * @returns `ok: true` with the `release` of the slot and the quota `reservation`, which a call
 *   that fails before producing anything gives back through `Admission.refund` (the gateway's
 *   only caller); or `ok: false` with the reason and the `Retry-After` the route should send.
 *   A refusal holds nothing: no slot and no quota.
 */
export function authorizeCapabilityAccess(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  options: AccessOptions,
): AccessVerdict {
  const now = options.now ?? Date.now();
  assertPassScope(caller, capabilityId);
  const refusal = findGateRefusal(caller, capabilityId, { ...options, now });
  if (refusal) return refusal;
  const slot = SLOT_TAKERS[options.slot ?? getCapabilityDefinition(capabilityId).kind](caller);
  if (!slot.granted) return refuse(slot.reason);
  let quota: QuotaStep;
  try {
    quota = reserveCallerQuota(caller, capabilityId, { units: options.units, now });
  } catch (error) {
    // The slot is not the caller's yet: nothing will ever release it if the reservation threw.
    slot.release();
    throw error;
  }
  if (!quota.granted) {
    slot.release();
    return refuse('quota_exceeded', secondsUntilQuotaReset(now));
  }
  return { ok: true, release: slot.release, reservation: quota.reservation };
}
