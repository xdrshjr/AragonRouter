/**
 * Books the result of one upstream call (or probe) against a capability credential
 * (spec §5.11). The rules mirror `bookCredentialOutcome` of the text pool, over the
 * `capability_credentials` columns: the cooldown ladder, the failure debounce and the
 * "this was not the key's fault" outcomes are the same functions, imported, not copied.
 * It never touches `provider_credentials`, so a failing image upstream can never turn an
 * LLM key unhealthy.
 */

import { execute, queryOne } from '@/lib/db';
import { scrubKeyShaped } from '@/lib/provider-credentials/events';
import {
  FAILURE_DEBOUNCE_MS,
  LAST_ERROR_MAX,
  cooldownFor,
  isCredentialFailure,
} from '@/lib/provider-credentials/health';
import type { CredentialVerdict, FailureKind } from '@/lib/provider-credentials/health';
import { redactPreview } from '@/lib/upstream';
import type { CapabilityCredentialHealth, CapabilityCredentialRow, ProbeOutcome } from '../types';
import { CAPABILITY_SYSTEM_ACTORS, appendCapabilityEvent } from './events';

/** What a probe observed, kept next to the health columns it may or may not move. */
export interface CapabilityCheck {
  outcome: ProbeOutcome;
  latencyMs: number;
}

/** One outcome to book: the verdict, where it came from, and an optional probe observation. */
export interface BookCapabilityOutcomeInput {
  credentialId: string;
  verdict: CredentialVerdict;
  source: 'traffic' | 'probe';
  now?: number;
  /** A probe's observation: written to the `last_check_*` columns in the same statement. */
  check?: CapabilityCheck;
  /** Secrets that must not survive in `last_error` or the event detail. */
  secrets?: Array<string | null | undefined>;
  /** Timeline actor of a health change; defaults to the traffic / probe subsystem. */
  actor?: string;
}

/** The credential's health before and after a booking; `changed` means they differ. */
export interface BookCapabilityOutcomeResult {
  changed: boolean;
  from: CapabilityCredentialHealth;
  to: CapabilityCredentialHealth;
}

type BookingRow = Pick<
  CapabilityCredentialRow,
  | 'id'
  | 'provider_id'
  | 'label'
  | 'health'
  | 'consecutive_failures'
  | 'cooldown_until'
  | 'last_failure_at'
> & { capability_id: string };

/** Columns a booked outcome may move; `undefined` leaves the column alone. */
interface OutcomeColumns {
  health?: CapabilityCredentialHealth;
  consecutiveFailures?: number;
  cooldownUntil?: number | null;
  lastFailureAt?: number;
  lastSuccessAt?: number;
  isSuccess?: boolean;
  isFailure?: boolean;
}

function readBookingRow(credentialId: string): BookingRow | undefined {
  return queryOne<BookingRow>(
    `SELECT c.id, c.provider_id, c.label, c.health, c.consecutive_failures, c.cooldown_until,
            c.last_failure_at, p.capability_id
       FROM capability_credentials c
       JOIN capability_providers p ON p.id = c.provider_id
      WHERE c.id = ?`,
    [credentialId],
  );
}

function clipError(input: BookCapabilityOutcomeInput): string | null {
  const message = input.verdict.message;
  if (!message) return null;
  return redactPreview(scrubKeyShaped(message), input.secrets ?? [], LAST_ERROR_MAX) || null;
}

/** Columns that follow from a failed attempt, including the 5 s debounce rule. */
function failureColumns(
  kind: FailureKind,
  verdict: CredentialVerdict,
  row: BookingRow,
  now: number,
): OutcomeColumns {
  const previousUntil = row.cooldown_until === null ? null : Number(row.cooldown_until);
  const isCooling = previousUntil !== null && previousUntil > now;
  const sinceLast = row.last_failure_at === null ? Infinity : now - Number(row.last_failure_at);
  const isDebounced = isCooling && sinceLast < FAILURE_DEBOUNCE_MS;
  const failures = Number(row.consecutive_failures) + (isDebounced ? 0 : 1);
  const until = now + cooldownFor(kind, failures, verdict.retryAfterMs);
  return {
    health: kind,
    consecutiveFailures: failures,
    cooldownUntil: isDebounced ? Math.max(previousUntil ?? 0, until) : until,
    // Anchor the burst window at its first failure, or a steady trickle never escalates.
    lastFailureAt: isDebounced ? undefined : now,
    isFailure: true,
  };
}

function successColumns(now: number): OutcomeColumns {
  return {
    health: 'ok',
    consecutiveFailures: 0,
    cooldownUntil: null,
    lastSuccessAt: now,
    isSuccess: true,
  };
}

function writeOutcome(
  input: BookCapabilityOutcomeInput,
  columns: OutcomeColumns,
  now: number,
): void {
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
  if (input.source === 'traffic') {
    set('last_used_at', now);
    if (columns.isSuccess) assignments.push('success_count = success_count + 1');
    if (columns.isFailure) assignments.push('failure_count = failure_count + 1');
  } else {
    // A probe does not count as traffic: the lifetime counters and `last_used_at` are the
    // gateway's, while the "last check" columns are the probe's.
    set('last_checked_at', now);
    set('last_check_latency_ms', input.check?.latencyMs ?? null);
    set('last_check_outcome', input.check?.outcome ?? null);
  }
  params.push(input.credentialId);
  execute(`UPDATE capability_credentials SET ${assignments.join(', ')} WHERE id = ?`, params);
}

/**
 * Book one outcome against a credential. Shared by live traffic and probes.
 *
 * `request` / `model_denied` / `aborted` outcomes book nothing: the key is not at fault. A
 * failure inside {@link FAILURE_DEBOUNCE_MS} of the previous one on a key that is already
 * cooling only extends the cooldown, so a burst of in-flight requests does not climb the
 * ladder in one step. A change of `health` appends a `health_changed` event *after* the
 * update, so the books never depend on the event table.
 *
 * A credential deleted while its request was in flight is not an error: the result then
 * reads `unknown -> unknown`, unchanged.
 */
export function bookCapabilityOutcome(
  input: BookCapabilityOutcomeInput,
): BookCapabilityOutcomeResult {
  const now = input.now ?? Date.now();
  const kind = input.verdict.kind;
  const row = readBookingRow(input.credentialId);
  if (!row) return { changed: false, from: 'unknown', to: 'unknown' };
  const from = row.health;
  if (kind !== 'ok' && !isCredentialFailure(kind)) return { changed: false, from, to: from };
  const columns =
    kind === 'ok' ? successColumns(now) : failureColumns(kind, input.verdict, row, now);
  writeOutcome(input, columns, now);
  const to = columns.health ?? from;
  if (to !== from) {
    appendCapabilityEvent({
      capabilityId: row.capability_id,
      providerId: row.provider_id,
      credentialId: row.id,
      label: row.label,
      kind: 'health_changed',
      fromHealth: from,
      toHealth: to,
      status: input.verdict.status,
      detail: clipError(input),
      actor: input.actor ?? defaultActor(input.source),
      secrets: input.secrets,
      now,
    });
  }
  return { changed: to !== from, from, to };
}

function defaultActor(source: 'traffic' | 'probe'): string {
  return source === 'probe' ? CAPABILITY_SYSTEM_ACTORS.probe : CAPABILITY_SYSTEM_ACTORS.traffic;
}

/**
 * Record what a probe saw without judging the key: `not_entitled`, `unreachable`,
 * `upstream_error` and `unverifiable` say nothing about whether the key itself is good, so
 * only the three `last_check_*` columns move. Health, cooldown, counters, `last_status` and
 * `last_error` stay exactly as they were.
 */
export function recordCapabilityCheck(input: {
  credentialId: string;
  check: CapabilityCheck;
  now?: number;
}): void {
  execute(
    `UPDATE capability_credentials
        SET last_checked_at = ?, last_check_latency_ms = ?, last_check_outcome = ?
      WHERE id = ?`,
    [input.now ?? Date.now(), input.check.latencyMs, input.check.outcome, input.credentialId],
  );
}

/**
 * Forget everything the gateway learned about keys (health, cooldown, last result), as an
 * administrator's "reset". Returns how many rows were reset.
 */
export function resetCapabilityHealth(ids: readonly string[], now: number = Date.now()): number {
  if (ids.length === 0) return 0;
  const marks = ids.map(() => '?').join(', ');
  return execute(
    `UPDATE capability_credentials
        SET health = 'unknown', consecutive_failures = 0, cooldown_until = NULL,
            last_error = NULL, last_status = NULL, updated_at = ?
      WHERE id IN (${marks})`,
    [now, ...ids],
  ).changes;
}
