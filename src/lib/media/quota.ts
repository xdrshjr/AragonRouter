/**
 * Daily quota of the media capabilities (spec §5.4, §8.6, §8.10).
 *
 * One table, `capability_quotas`, plays two roles: an *override* of the default limit
 * (`daily_limit`) and the *day counter* (`used_today` + `window_started_at`). Two rules keep
 * the roles from corrupting each other (RV-7):
 *
 * - "restore inheritance" sets `daily_limit` to NULL and never deletes the row, otherwise the
 *   day's counter would vanish and "set an override, restore it" would be a free reset;
 * - the override list only shows rows whose `daily_limit` is not NULL, otherwise every
 *   account that ever called a capability would appear as an override.
 *
 * The window is the UTC calendar day. Reservation is one atomic `UPDATE` (the process is
 * single-threaded and `node:sqlite` is synchronous, so no lock is needed), which is what
 * makes "50 concurrent calls against a limit of 10 admit exactly 10" hold.
 */

import { getApiKey } from '@/lib/apikeys';
import { resolveMediaQuotaPct } from '@/lib/billing/entitlement';
import { execute, queryAll, queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { appendCapabilityEvent } from './credentials/events';
import { getCapability, MAX_DAILY_LIMIT } from './catalog';
import { ProviderValidationError } from './errors';
import { getCapabilityDefinition } from './registry';
import type { CapabilityId, MediaCaller, QuotaUnit } from './types';

export const DAY_MS = 86_400_000;

/** First millisecond of the UTC day that contains `now`. */
export function dayStartOf(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS;
}

export type QuotaScopeType = 'user' | 'key';

/** Who a quota row belongs to: an account, or a system-level key that has no account. */
export interface QuotaScope {
  scopeType: QuotaScopeType;
  scopeId: string;
}

/**
 * Who a quota scope is, in words: the username of an account or the name of a system-level
 * key. A scope whose account or key has since been removed falls back to its id.
 */
export function labelQuotaScope(scope: QuotaScope): string {
  if (scope.scopeType === 'user') return getUserById(scope.scopeId)?.username ?? scope.scopeId;
  return getApiKey(scope.scopeId)?.name ?? scope.scopeId;
}

/**
 * The scope a caller's calls are charged to: the account when there is one, otherwise the
 * key (a system-level key).
 *
 * @throws Error when the caller has neither, which `authorizeMediaCaller` never produces.
 */
export function quotaScopeOf(caller: Pick<MediaCaller, 'userId' | 'apiKeyId'>): QuotaScope {
  if (caller.userId !== null) return { scopeType: 'user', scopeId: caller.userId };
  if (caller.apiKeyId !== null) return { scopeType: 'key', scopeId: caller.apiKeyId };
  throw new Error('a media caller needs a user or an API key to be charged a quota');
}

/** What a granted reservation remembers, so a refund lands on the same counter and day. */
export interface QuotaReservation {
  readonly scope: QuotaScope;
  readonly capabilityId: CapabilityId;
  readonly units: number;
  /** UTC day start the units were counted against. */
  readonly day: number;
}

/** Units already refunded per reservation: a second `releaseQuota` must not refund twice. */
const refundedUnits = new WeakMap<QuotaReservation, number>();

/** Arguments of {@link reserveQuota}. */
export interface ReserveQuotaOptions {
  scope: QuotaScope;
  capabilityId: CapabilityId;
  units: number;
  /** Resolved before the call; `0` = unlimited (the units are still counted). */
  limit: number;
  now?: number;
}

/**
 * Atomically count `units` against today's quota.
 *
 * @returns the reservation, or `null` when it would pass `limit`. A refusal changes nothing.
 * @throws Error when `units` is not a positive integer.
 */
export function reserveQuota(options: ReserveQuotaOptions): QuotaReservation | null {
  const { scope, capabilityId, units, limit } = options;
  if (!Number.isInteger(units) || units < 1) {
    throw new Error(`quota units must be a positive integer, got ${units}`);
  }
  const now = options.now ?? Date.now();
  const day = dayStartOf(now);
  execute(
    `INSERT OR IGNORE INTO capability_quotas
       (scope_type, scope_id, capability_id, used_today, window_started_at, updated_at)
     VALUES (?, ?, ?, 0, ?, ?)`,
    [scope.scopeType, scope.scopeId, capabilityId, day, now],
  );
  const counted = execute(
    `UPDATE capability_quotas
        SET used_today = (CASE WHEN window_started_at < ? THEN 0 ELSE used_today END) + ?,
            window_started_at = ?, updated_at = ?
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ?
        AND (? = 0
             OR (CASE WHEN window_started_at < ? THEN 0 ELSE used_today END) + ? <= ?)`,
    [day, units, day, now, scope.scopeType, scope.scopeId, capabilityId, limit, day, units, limit],
  );
  if (counted.changes !== 1) return null;
  return { scope, capabilityId, units, day };
}

/** Arguments of {@link releaseQuota}. */
export interface ReleaseQuotaOptions {
  /** Units to give back; defaults to everything still held (the rest of a partial success). */
  units?: number;
  now?: number;
}

/**
 * Give units of a reservation back (a failed submission, or the unused part of a batch).
 *
 * The refund only lands while the counter is still on the day it was taken from, so a
 * rollback after UTC midnight cannot reduce somebody's new day, and it never goes below
 * zero. Calling it again for the same reservation refunds at most what is still held.
 */
export function releaseQuota(
  reservation: QuotaReservation,
  options: ReleaseQuotaOptions = {},
): void {
  const alreadyRefunded = refundedUnits.get(reservation) ?? 0;
  const held = reservation.units - alreadyRefunded;
  const units = Math.min(options.units ?? held, held);
  if (units < 1) return;
  refundedUnits.set(reservation, alreadyRefunded + units);
  execute(
    `UPDATE capability_quotas
        SET used_today = MAX(0, used_today - ?), updated_at = ?
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ? AND window_started_at = ?`,
    [
      units,
      options.now ?? Date.now(),
      reservation.scope.scopeType,
      reservation.scope.scopeId,
      reservation.capabilityId,
      reservation.day,
    ],
  );
}

interface QuotaRow {
  daily_limit: number | null;
  used_today: number;
  window_started_at: number;
}

function findQuotaRow(scope: QuotaScope, capabilityId: CapabilityId): QuotaRow | undefined {
  return queryOne<QuotaRow>(
    `SELECT daily_limit, used_today, window_started_at FROM capability_quotas
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ?`,
    [scope.scopeType, scope.scopeId, capabilityId],
  );
}

/** Units counted today; a counter from an earlier day reads as zero. */
function usedOnDay(row: QuotaRow | undefined, day: number): number {
  if (!row || Number(row.window_started_at) !== day) return 0;
  return Number(row.used_today);
}

/**
 * The daily limit that applies to a scope: its own override, else the capability default.
 * `0` means unlimited.
 */
export function resolveDailyLimit(scope: QuotaScope, capabilityId: CapabilityId): number {
  const override = findQuotaRow(scope, capabilityId)?.daily_limit;
  if (override !== null && override !== undefined) return Number(override);
  const row = getCapability(capabilityId);
  const base = row ? Number(row.default_daily_limit) : getCapabilityDefinition(capabilityId).defaultDailyLimit;
  return scalePlanQuota(scope, base);
}

/**
 * Subscription multiplier (spec 5.6): an account's plan scales the default daily limit.
 * A default of 0 (unlimited) stays unlimited, and a system-level key has no plan.
 */
function scalePlanQuota(scope: QuotaScope, base: number): number {
  if (scope.scopeType !== 'user' || base <= 0) return base;
  const pct = resolveMediaQuotaPct(scope.scopeId);
  return pct === 100 ? base : Math.ceil((base * pct) / 100);
}

/** What `GET /api/v1/capabilities` reports about the caller's own quota. */
export interface QuotaView {
  unit: QuotaUnit;
  /** `0` = unlimited; always `0` for an administrator, who is exempt. */
  dailyLimit: number;
  used: number;
  /** `null` when unlimited. */
  remaining: number | null;
  /** Epoch ms of the next UTC midnight. */
  resetsAt: number;
}

/** The caller's quota for one capability, as of `now`. */
export function getQuotaView(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  now: number = Date.now(),
): QuotaView {
  const scope = quotaScopeOf(caller);
  const day = dayStartOf(now);
  const used = usedOnDay(findQuotaRow(scope, capabilityId), day);
  const dailyLimit = caller.isAdmin ? 0 : resolveDailyLimit(scope, capabilityId);
  return {
    unit: getCapabilityDefinition(capabilityId).quotaUnit,
    dailyLimit,
    used,
    remaining: dailyLimit === 0 ? null : Math.max(0, dailyLimit - used),
    resetsAt: day + DAY_MS,
  };
}

/** Seconds until the next UTC midnight, at least 1: the `Retry-After` of a spent quota. */
export function secondsUntilQuotaReset(now: number): number {
  return Math.max(1, Math.ceil((dayStartOf(now) + DAY_MS - now) / 1000));
}

/** One row of the override list. */
export interface QuotaOverride {
  scope: QuotaScope;
  capabilityId: CapabilityId;
  /** `0` = unlimited. */
  dailyLimit: number;
  /** Units used today under this override. */
  used: number;
  updatedAt: number;
}

interface OverrideRow extends QuotaRow {
  scope_id: string;
  capability_id: CapabilityId;
  updated_at: number;
}

/** Arguments of {@link listQuotaOverrides}. */
export interface ListQuotaOverridesOptions {
  scopeType: QuotaScopeType;
  now?: number;
}

/**
 * The overrides of one scope type. Only rows with a `daily_limit` are listed: the rest are
 * plain day counters and would drown the list (RV-7).
 */
export function listQuotaOverrides(options: ListQuotaOverridesOptions): QuotaOverride[] {
  const day = dayStartOf(options.now ?? Date.now());
  const rows = queryAll<OverrideRow>(
    `SELECT scope_id, capability_id, daily_limit, used_today, window_started_at, updated_at
       FROM capability_quotas
      WHERE scope_type = ? AND daily_limit IS NOT NULL
      ORDER BY scope_id ASC, capability_id ASC`,
    [options.scopeType],
  );
  return rows.map((row) => ({
    scope: { scopeType: options.scopeType, scopeId: row.scope_id },
    capabilityId: row.capability_id,
    dailyLimit: Number(row.daily_limit),
    used: usedOnDay(row, day),
    updatedAt: Number(row.updated_at),
  }));
}

/** Which override a write touches, and who is writing. */
export interface QuotaOverrideTarget {
  scope: QuotaScope;
  capabilityId: CapabilityId;
  /** Who changed it, for the audit timeline. */
  actor: string;
  now?: number;
}

function describeLimit(limit: number | null | undefined): string {
  if (limit === null || limit === undefined) return 'inherited';
  return limit === 0 ? 'unlimited' : String(limit);
}

function recordQuotaChange(
  target: QuotaOverrideTarget,
  before: number | null | undefined,
  after: number | null,
): void {
  const { scope } = target;
  const change = `${describeLimit(before)} -> ${describeLimit(after)}`;
  appendCapabilityEvent({
    capabilityId: target.capabilityId,
    kind: 'quota_changed',
    // The name, not the id: the activity tab is read by people asking who changed whose quota.
    detail: `override ${scope.scopeType}:${labelQuotaScope(scope)} ${change}`,
    actor: target.actor,
    now: target.now,
  });
}

/**
 * Create or change an override (`0` = unlimited). The upsert only writes `daily_limit`: the
 * day counter of an account that already has a row is left exactly as it was.
 *
 * @throws ProviderValidationError when `dailyLimit` is not an integer in 0..100000.
 */
export function setQuotaOverride(target: QuotaOverrideTarget & { dailyLimit: number }): void {
  const { scope, capabilityId, dailyLimit } = target;
  if (!Number.isInteger(dailyLimit) || dailyLimit < 0 || dailyLimit > MAX_DAILY_LIMIT) {
    throw new ProviderValidationError(
      `dailyLimit must be an integer between 0 and ${MAX_DAILY_LIMIT}`,
      'dailyLimit',
    );
  }
  const before = findQuotaRow(scope, capabilityId)?.daily_limit;
  execute(
    `INSERT INTO capability_quotas
       (scope_type, scope_id, capability_id, daily_limit, used_today, window_started_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)
     ON CONFLICT (scope_type, scope_id, capability_id)
     DO UPDATE SET daily_limit = excluded.daily_limit, updated_at = excluded.updated_at`,
    [scope.scopeType, scope.scopeId, capabilityId, dailyLimit, target.now ?? Date.now()],
  );
  recordQuotaChange(target, before, dailyLimit);
}

/**
 * Restore inheritance: `daily_limit` goes back to NULL and the row stays, so today's counter
 * survives (RV-7).
 *
 * @returns whether there was an override to clear.
 */
export function clearQuotaOverride(target: QuotaOverrideTarget): boolean {
  const { scope, capabilityId } = target;
  const before = findQuotaRow(scope, capabilityId)?.daily_limit;
  const cleared = execute(
    `UPDATE capability_quotas SET daily_limit = NULL, updated_at = ?
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ? AND daily_limit IS NOT NULL`,
    [target.now ?? Date.now(), scope.scopeType, scope.scopeId, capabilityId],
  );
  if (cleared.changes === 0) return false;
  recordQuotaChange(target, before, null);
  return true;
}

/**
 * Delete the rows nobody needs any more: no override, and a counter from an earlier day.
 * A row with an override is never pruned. Meant for the scheduler's hourly tick.
 *
 * @returns how many rows were removed.
 */
export function pruneQuotaRows(now: number = Date.now()): number {
  return execute(
    'DELETE FROM capability_quotas WHERE daily_limit IS NULL AND window_started_at < ?',
    [dayStartOf(now)],
  ).changes;
}
