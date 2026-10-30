import { execute } from '@/lib/db';
import type { CredentialHealth } from '@/lib/types';
import { redactPreview } from '@/lib/upstream';
import { SYSTEM_ACTORS, appendCredentialEvent } from './events';
import { findCredentialRow } from './repository';

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** Transient failures: 30 s, 2 min, then 5 min. Same ladder as route targets. */
export const TRANSIENT_COOLDOWN_STEPS_MS: readonly number[] = [
  30 * SECOND_MS,
  2 * MINUTE_MS,
  5 * MINUTE_MS,
];
/** Revoked / rejected key: 5 min, then 30 min. */
export const INVALID_COOLDOWN_STEPS_MS: readonly number[] = [5 * MINUTE_MS, 30 * MINUTE_MS];
/** Out of quota / billing: 30 min, then 2 h. */
export const EXHAUSTED_COOLDOWN_STEPS_MS: readonly number[] = [30 * MINUTE_MS, 2 * HOUR_MS];
export const RETRY_AFTER_MIN_MS = SECOND_MS;
export const RETRY_AFTER_MAX_MS = 10 * MINUTE_MS;
/** A second failure inside this window of the previous one does not escalate. */
export const FAILURE_DEBOUNCE_MS = 5 * SECOND_MS;
export const LAST_ERROR_MAX = 300;

/** How an upstream answer reflects on the credential that was used. */
export type CredentialOutcomeKind =
  | 'ok'
  | 'invalid'
  | 'exhausted'
  | 'rate_limited'
  | 'error'
  /** The request itself was wrong (400/404/422...): the key is not at fault. */
  | 'request'
  /**
   * The key is fine but may not use *this model* (a request x key property). The pool
   * tries the next key and books nothing against this one.
   */
  | 'model_denied'
  /** The client went away: nothing is known about the key. */
  | 'aborted';

export type FailureKind = 'invalid' | 'exhausted' | 'rate_limited' | 'error';

export interface CredentialVerdict {
  kind: CredentialOutcomeKind;
  status: number | null;
  /** Text destined for `last_error`; it is redacted and clipped when booked. */
  message: string | null;
  /** Parsed `Retry-After`, only for `rate_limited`. */
  retryAfterMs?: number | null;
}

const QUOTA_PATTERN =
  /insufficient_quota|billing|credit balance|quota (exceeded|exhausted)|exceeded your current quota/i;
const BAD_KEY_PATTERN = /api[ _-]?key.*(invalid|not valid|incorrect)|invalid.*api[ _-]?key/i;

/**
 * Wording of "this key may not use this model". Deliberately narrow: a miss falls back to
 * the conservative `403 = invalid`, a false hit would excuse a dead key. `[^\n]{0,N}` and
 * not `[^.]{0,N}` because model ids carry dots (`gpt-4.1`, `claude-3.5-sonnet`); every
 * quantifier is bounded, so there is no backtracking blow-up on a 256 KiB body.
 * Anthropic's generic "permission to use the specified resource" never says "model", so
 * it stays `invalid` until a verified sample says otherwise.
 */
const MODEL_ACCESS_BRANCHES: readonly RegExp[] = [
  /does not exist or you do not have access/,
  /model_not_found/,
  /(do(es)? not|no) (have )?(access|permission)[^\n]{0,80}model/,
  /model[^\n]{0,80}not (allowed|permitted|authorized|available for)/,
  /model[^\n]{0,80}is not supported for this (api )?key/,
  /not authorized to (use|access)[^\n]{0,60}model/,
  /permission_error[\s\S]{0,4000}model/,
];
const MODEL_ACCESS_PATTERN = new RegExp(
  MODEL_ACCESS_BRANCHES.map((branch) => branch.source).join('|'),
  'i',
);

/** True when a 403/404 body says the key lacks access to the requested model. */
export function isModelAccessProblem(status: number, body: string): boolean {
  return (status === 403 || status === 404) && MODEL_ACCESS_PATTERN.test(body);
}

/**
 * Statuses whose body is read to tell a bad key / empty wallet from a plain error. A 404
 * is only worth reading when it is JSON (an API error), not an HTML "page not found".
 */
export function needsBodySniff(status: number, contentType?: string | null): boolean {
  if (status === 404) return Boolean(contentType && /json/i.test(contentType));
  return status === 400 || status === 403 || status === 429;
}

/** Parse `Retry-After` (seconds or HTTP-date) into a clamped delay in ms. */
export function parseRetryAfterMs(value: string | null | undefined, now: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  let delay: number;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    delay = Number(trimmed) * SECOND_MS;
  } else {
    const at = Date.parse(trimmed);
    if (!Number.isFinite(at)) return null;
    delay = at - now;
  }
  if (!Number.isFinite(delay)) return null;
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, Math.round(delay)));
}

export interface ClassifyInput {
  status: number;
  /** Body text, only consulted for 400/403/429 and JSON 404s. */
  bodyText?: string;
  retryAfter?: string | null;
  now?: number;
}

/** Map an upstream status (and, for a few statuses, its body) to a verdict. */
export function classifyCredentialStatus(input: ClassifyInput): CredentialVerdict {
  const { status } = input;
  const body = input.bodyText ?? '';
  const verdict = (kind: CredentialOutcomeKind): CredentialVerdict => ({
    kind,
    status,
    message: null,
  });
  if ((status >= 200 && status < 300) || status === 304) return verdict('ok');
  if (status === 402) return verdict('exhausted');
  if (status === 401) return verdict('invalid');
  if ((status === 429 || status === 403) && QUOTA_PATTERN.test(body)) return verdict('exhausted');
  if (isModelAccessProblem(status, body)) return verdict('model_denied');
  if (status === 403) return verdict('invalid');
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(input.retryAfter, input.now ?? Date.now());
    return { ...verdict('rate_limited'), retryAfterMs };
  }
  if (status === 400 && BAD_KEY_PATTERN.test(body)) return verdict('invalid');
  if (status === 408 || status >= 500 || status < 200 || status > 599) return verdict('error');
  return verdict('request');
}

/** True for outcomes that count against the credential and trigger a cooldown. */
export function isCredentialFailure(kind: CredentialOutcomeKind): kind is FailureKind {
  return kind === 'invalid' || kind === 'exhausted' || kind === 'rate_limited' || kind === 'error';
}

const LADDERS: Record<FailureKind, readonly number[]> = {
  invalid: INVALID_COOLDOWN_STEPS_MS,
  exhausted: EXHAUSTED_COOLDOWN_STEPS_MS,
  rate_limited: TRANSIENT_COOLDOWN_STEPS_MS,
  error: TRANSIENT_COOLDOWN_STEPS_MS,
};

/** Cooldown owed after `failures` consecutive failures of `kind`. */
export function cooldownFor(
  kind: FailureKind,
  failures: number,
  retryAfterMs?: number | null,
): number {
  if (kind === 'rate_limited' && retryAfterMs) return retryAfterMs;
  const steps = LADDERS[kind];
  const index = Math.min(Math.max(failures, 1), steps.length) - 1;
  return steps[index] ?? 0;
}

export type OutcomeSource = 'traffic' | 'probe';

export interface RecordOutcomeInput {
  credentialId: string;
  verdict: CredentialVerdict;
  source: OutcomeSource;
  latencyMs?: number | null;
  /** The secret(s) this request used; scrubbed from `last_error`. */
  secrets?: Array<string | null | undefined>;
  /** A probe that could not decide: only the "last check" columns move. */
  inconclusive?: boolean;
  /** Who caused it (timeline `actor`); defaults to the traffic / probe subsystem. */
  actor?: string;
  now?: number;
}

/** Health before and after a booked outcome; `null` when the credential is gone. */
export interface OutcomeTransition {
  previous: CredentialHealth | null;
  next: CredentialHealth | null;
  /** Patrol-detected consecutive `invalid` results after this outcome. */
  patrolInvalidStreak: number;
}

function clipError(input: RecordOutcomeInput): string | null {
  const message = input.verdict.message;
  if (!message) return null;
  return redactPreview(message, input.secrets ?? [], LAST_ERROR_MAX) || null;
}

/** Columns every booked outcome shares, in the order they are written. */
interface OutcomeColumns {
  health?: string;
  consecutiveFailures?: number;
  cooldownUntil?: number | null;
  lastFailureAt?: number;
  lastSuccessAt?: number;
  successInc?: number;
  failureInc?: number;
  patrolInvalidStreak?: number;
}

function writeOutcome(input: RecordOutcomeInput, columns: OutcomeColumns, now: number): void {
  const traffic = input.source === 'traffic';
  const assignments: string[] = ['last_status = ?', 'last_error = ?', 'updated_at = ?'];
  const params: (string | number | null)[] = [input.verdict.status, clipError(input), now];
  const set = (column: string, value: string | number | null | undefined): void => {
    if (value === undefined) return;
    assignments.push(`${column} = ?`);
    params.push(value);
  };
  set('health', columns.health);
  set('consecutive_failures', columns.consecutiveFailures);
  set('cooldown_until', columns.cooldownUntil);
  set('last_failure_at', columns.lastFailureAt);
  set('last_success_at', columns.lastSuccessAt);
  set('patrol_invalid_streak', columns.patrolInvalidStreak);
  if (traffic) {
    set('last_used_at', now);
  } else {
    set('last_checked_at', now);
    set('last_check_latency_ms', input.latencyMs ?? null);
  }
  if (traffic && columns.successInc) assignments.push('success_count = success_count + 1');
  if (traffic && columns.failureInc) assignments.push('failure_count = failure_count + 1');
  params.push(input.credentialId);
  execute(`UPDATE provider_credentials SET ${assignments.join(', ')} WHERE id = ?`, params);
}

/**
 * The patrol-owned `invalid` streak after an outcome (`undefined` = leave it alone).
 *
 * Only the patrol's own `invalid` results count toward auto-disable: a 403 on live
 * traffic may merely mean "this model is not allowed for this key". Any success, and any
 * other failure the patrol sees, proves the key is not simply revoked, so they clear it.
 */
function nextInvalidStreak(
  kind: CredentialOutcomeKind,
  actor: string,
  current: number,
): number | undefined {
  if (kind === 'ok') return 0;
  if (actor !== SYSTEM_ACTORS.patrol || !isCredentialFailure(kind)) return undefined;
  return kind === 'invalid' ? current + 1 : 0;
}

function defaultActor(source: OutcomeSource): string {
  return source === 'probe' ? SYSTEM_ACTORS.probe : SYSTEM_ACTORS.traffic;
}

/** Columns that follow from a failed attempt, including the debounce rule. */
function failureColumns(
  input: RecordOutcomeInput,
  kind: FailureKind,
  row: NonNullable<ReturnType<typeof findCredentialRow>>,
  now: number,
): OutcomeColumns {
  const previousUntil = row.cooldown_until === null ? null : Number(row.cooldown_until);
  const cooling = previousUntil !== null && previousUntil > now;
  const sinceLast = row.last_failure_at === null ? Infinity : now - Number(row.last_failure_at);
  const debounced = cooling && sinceLast < FAILURE_DEBOUNCE_MS;
  const failures = Number(row.consecutive_failures) + (debounced ? 0 : 1);
  const until = now + cooldownFor(kind, failures, input.verdict.retryAfterMs);
  return {
    health: kind,
    consecutiveFailures: failures,
    cooldownUntil: debounced ? Math.max(previousUntil ?? 0, until) : until,
    // Anchor the burst window at its first failure, or a steady trickle never escalates.
    lastFailureAt: debounced ? undefined : now,
    failureInc: 1,
  };
}

/**
 * Book one outcome against a credential. Shared by live traffic and probes.
 *
 * `request` / `aborted` outcomes never touch the key. `source: 'probe'` leaves the
 * lifetime success/failure counters alone (they count live traffic) but still moves
 * `health`, the cooldown and the "last check" columns. A failure that lands inside
 * {@link FAILURE_DEBOUNCE_MS} of the previous one on a key that is already cooling
 * only extends the cooldown: a burst of in-flight requests must not climb the ladder
 * in one step.
 *
 * A change of `health` is appended to the credential's timeline *after* the update, so
 * the books never depend on the event table. The read and the write below share one
 * synchronous block (`node:sqlite` is synchronous), so the transition is atomic here.
 */
export function bookCredentialOutcome(input: RecordOutcomeInput): OutcomeTransition {
  const now = input.now ?? Date.now();
  const kind = input.verdict.kind;
  const actor = input.actor ?? defaultActor(input.source);
  const row = findCredentialRow(input.credentialId);
  const gone: OutcomeTransition = { previous: null, next: null, patrolInvalidStreak: 0 };
  if (!row) return gone;
  const previous = row.health;
  const streak = Number(row.patrol_invalid_streak ?? 0);
  const unchanged: OutcomeTransition = { previous, next: previous, patrolInvalidStreak: streak };
  if (input.inconclusive) {
    writeOutcome(input, {}, now);
    return unchanged;
  }
  if (kind !== 'ok' && !isCredentialFailure(kind)) return unchanged;
  const patrolInvalidStreak = nextInvalidStreak(kind, actor, streak);
  const columns: OutcomeColumns =
    kind === 'ok'
      ? {
          health: 'ok',
          consecutiveFailures: 0,
          cooldownUntil: null,
          lastSuccessAt: now,
          successInc: 1,
        }
      : failureColumns(input, kind as FailureKind, row, now);
  writeOutcome(input, { ...columns, patrolInvalidStreak }, now);
  const next = (columns.health ?? previous) as CredentialHealth;
  if (next !== previous) {
    appendCredentialEvent({
      providerId: row.provider_id,
      credentialId: row.id,
      label: row.label,
      kind: 'health_changed',
      fromHealth: previous,
      toHealth: next,
      status: input.verdict.status,
      detail: clipError(input),
      actor,
      secrets: input.secrets,
      now,
    });
  }
  return { previous, next, patrolInvalidStreak: patrolInvalidStreak ?? streak };
}

/**
 * {@link bookCredentialOutcome} for callers that only need the books kept. Kept as a
 * `void` function so existing call sites (and their typed callbacks) stay valid.
 */
export function recordCredentialOutcome(input: RecordOutcomeInput): void {
  bookCredentialOutcome(input);
}

/** Forget everything the gateway learned about keys (health, cooldown, last result). */
export function resetCredentialHealth(ids: readonly string[], now: number = Date.now()): number {
  if (ids.length === 0) return 0;
  const marks = ids.map(() => '?').join(', ');
  const result = execute(
    `UPDATE provider_credentials
        SET health = 'unknown', consecutive_failures = 0, cooldown_until = NULL,
            last_error = NULL, last_status = NULL, patrol_invalid_streak = 0, updated_at = ?
      WHERE id IN (${marks})`,
    [now, ...ids],
  );
  return result.changes;
}
