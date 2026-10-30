import { execute } from '@/lib/db';
import { redactPreview } from '@/lib/upstream';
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

/** Statuses whose body is read to tell a bad key / empty wallet from a plain error. */
export function needsBodySniff(status: number): boolean {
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
  /** Body text, only consulted for 400/403/429. */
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
  now?: number;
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
 * Book one outcome against a credential. Shared by live traffic and probes.
 *
 * `request` / `aborted` outcomes never touch the key. `source: 'probe'` leaves the
 * lifetime success/failure counters alone (they count live traffic) but still moves
 * `health`, the cooldown and the "last check" columns. A failure that lands inside
 * {@link FAILURE_DEBOUNCE_MS} of the previous one on a key that is already cooling
 * only extends the cooldown: a burst of in-flight requests must not climb the ladder
 * in one step.
 */
export function recordCredentialOutcome(input: RecordOutcomeInput): void {
  const now = input.now ?? Date.now();
  const kind = input.verdict.kind;
  if (input.inconclusive) {
    writeOutcome(input, {}, now);
    return;
  }
  if (kind === 'ok') {
    const columns = {
      health: 'ok',
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastSuccessAt: now,
      successInc: 1,
    };
    writeOutcome(input, columns, now);
    return;
  }
  if (!isCredentialFailure(kind)) return;
  const row = findCredentialRow(input.credentialId);
  if (!row) return;
  const previousUntil = row.cooldown_until === null ? null : Number(row.cooldown_until);
  const cooling = previousUntil !== null && previousUntil > now;
  const sinceLast = row.last_failure_at === null ? Infinity : now - Number(row.last_failure_at);
  const recent = sinceLast < FAILURE_DEBOUNCE_MS;
  const debounced = cooling && recent;
  const failures = Number(row.consecutive_failures) + (debounced ? 0 : 1);
  const until = now + cooldownFor(kind, failures, input.verdict.retryAfterMs);
  writeOutcome(
    input,
    {
      health: kind,
      consecutiveFailures: failures,
      cooldownUntil: debounced ? Math.max(previousUntil ?? 0, until) : until,
      // Anchor the burst window at its first failure, or a steady trickle never escalates.
      lastFailureAt: debounced ? undefined : now,
      failureInc: 1,
    },
    now,
  );
}

/** Forget everything the gateway learned about keys (health, cooldown, last result). */
export function resetCredentialHealth(ids: readonly string[], now: number = Date.now()): number {
  if (ids.length === 0) return 0;
  const marks = ids.map(() => '?').join(', ');
  const result = execute(
    `UPDATE provider_credentials
        SET health = 'unknown', consecutive_failures = 0, cooldown_until = NULL,
            last_error = NULL, last_status = NULL, updated_at = ?
      WHERE id IN (${marks})`,
    [now, ...ids],
  );
  return result.changes;
}
