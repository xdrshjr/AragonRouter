/**
 * The capability catalog and its tier matrix (spec §5.5, §8.1, §8.2).
 *
 * The six capabilities are a constant in `registry.ts`; this module only mirrors them into
 * the `capabilities` table so an administrator can switch one off, set its default quota and
 * choose which tiers may use it. The tier matrix lives here too: both tables key on
 * `capabilities.id`, and splitting them only makes readers jump between files.
 *
 * Every write appends one `capability_events` row for the audit timeline.
 */

import {
  execute,
  getDb,
  queryAll,
  queryOne,
  withTransaction,
  type SqliteDatabase,
} from '@/lib/db';
import { USER_TIERS, type UserTier } from '@/lib/types';
import { appendCapabilityEvent } from './credentials/events';
import { CapabilityNotFoundError, ProviderValidationError } from './errors';
import { listCapabilityDefinitions } from './registry';
import { CAPABILITY_IDS, isCapabilityId, type CapabilityId, type CapabilityRow } from './types';

/** Largest default daily quota the `capabilities.default_daily_limit` CHECK accepts. */
export const MAX_DAILY_LIMIT = 100_000;

/** Databases that already have their six rows; a new handle (tests) is seeded again. */
const seededDatabases = new WeakSet<SqliteDatabase>();

/**
 * Make sure the six capability rows exist.
 *
 * `DO NOTHING`, never `DO UPDATE`: a capability an administrator switched off must stay off
 * across restarts instead of being revived by the seed. Cheap to call on every read, so
 * the first request after upgrading an old database already finds its rows.
 */
export function ensureCapabilityCatalog(): void {
  const db = getDb();
  if (seededDatabases.has(db)) return;
  const now = Date.now();
  withTransaction(() => {
    for (const definition of listCapabilityDefinitions()) {
      execute(
        `INSERT INTO capabilities
           (id, enabled, default_daily_limit, sort_order, created_at, updated_at)
         VALUES (?, 1, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
        [definition.id, definition.defaultDailyLimit, definition.sortOrder, now, now],
        db,
      );
    }
  }, db);
  seededDatabases.add(db);
}

const CAPABILITY_COLUMNS =
  'id, enabled, default_daily_limit, sort_order, created_at, updated_at';

/** The six capabilities in display order. */
export function listCapabilities(): CapabilityRow[] {
  ensureCapabilityCatalog();
  return queryAll<CapabilityRow>(
    `SELECT ${CAPABILITY_COLUMNS} FROM capabilities ORDER BY sort_order ASC, id ASC`,
  );
}

/** One capability row, or `null` when it is missing from the table. */
export function getCapability(id: CapabilityId): CapabilityRow | null {
  ensureCapabilityCatalog();
  const row = queryOne<CapabilityRow>(
    `SELECT ${CAPABILITY_COLUMNS} FROM capabilities WHERE id = ?`,
    [id],
  );
  return row ?? null;
}

function requireCapability(id: CapabilityId): CapabilityRow {
  const row = getCapability(id);
  if (!row) throw new CapabilityNotFoundError(`unknown capability: ${id}`);
  return row;
}

function describeSwitch(enabled: number): string {
  return enabled === 1 ? 'on' : 'off';
}

/**
 * Switch a capability on or off.
 *
 * @param actor who did it, for the audit timeline.
 * @returns the row after the change; an unchanged value writes nothing.
 * @throws CapabilityNotFoundError when the capability has no row.
 */
export function setCapabilityEnabled(
  id: CapabilityId,
  enabled: boolean,
  actor: string,
  now: number = Date.now(),
): CapabilityRow {
  const previous = requireCapability(id);
  const next = enabled ? 1 : 0;
  if (Number(previous.enabled) === next) return previous;
  execute('UPDATE capabilities SET enabled = ?, updated_at = ? WHERE id = ?', [next, now, id]);
  appendCapabilityEvent({
    capabilityId: id,
    kind: 'capability_toggled',
    detail: `enabled ${describeSwitch(Number(previous.enabled))} -> ${describeSwitch(next)}`,
    actor,
    now,
  });
  return { ...previous, enabled: next, updated_at: now };
}

/**
 * Set the default per-account daily quota of a capability (`0` = unlimited).
 *
 * @throws ProviderValidationError when `limit` is not an integer in 0..100000.
 * @throws CapabilityNotFoundError when the capability has no row.
 */
export function setCapabilityDefaultLimit(
  id: CapabilityId,
  limit: number,
  actor: string,
  now: number = Date.now(),
): CapabilityRow {
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_DAILY_LIMIT) {
    throw new ProviderValidationError(
      `defaultDailyLimit must be an integer between 0 and ${MAX_DAILY_LIMIT}`,
      'defaultDailyLimit',
    );
  }
  const previous = requireCapability(id);
  if (Number(previous.default_daily_limit) === limit) return previous;
  execute('UPDATE capabilities SET default_daily_limit = ?, updated_at = ? WHERE id = ?', [
    limit,
    now,
    id,
  ]);
  appendCapabilityEvent({
    capabilityId: id,
    kind: 'quota_changed',
    detail: `default daily limit ${previous.default_daily_limit} -> ${limit}`,
    actor,
    now,
  });
  return { ...previous, default_daily_limit: limit, updated_at: now };
}

interface GrantRow {
  capability_id: string;
  tier: string;
  allowed: number;
}

/** Every capability open to every tier: the matrix a missing row stands for. */
function openGrantMatrix(): Record<CapabilityId, Record<UserTier, boolean>> {
  const matrix = {} as Record<CapabilityId, Record<UserTier, boolean>>;
  for (const id of CAPABILITY_IDS) {
    matrix[id] = { basic: true, standard: true, premium: true };
  }
  return matrix;
}

/**
 * The tier matrix. A missing row means *allowed*, the same default-open rule as the LLM
 * matrix (`model_tier_grants`): only an explicit `allowed = 0` denies a tier.
 */
export function listCapabilityGrants(): Record<CapabilityId, Record<UserTier, boolean>> {
  ensureCapabilityCatalog();
  const matrix = openGrantMatrix();
  const rows = queryAll<GrantRow>(
    'SELECT capability_id, tier, allowed FROM capability_tier_grants',
  );
  for (const row of rows) {
    if (!isCapabilityId(row.capability_id)) continue;
    const tier = USER_TIERS.find((candidate) => candidate === row.tier);
    if (tier) matrix[row.capability_id][tier] = Number(row.allowed) === 1;
  }
  return matrix;
}

/** May this tier use this capability? Default open: only an explicit `allowed = 0` denies. */
export function isCapabilityAllowedForTier(id: CapabilityId, tier: UserTier): boolean {
  ensureCapabilityCatalog();
  const row = queryOne<{ allowed: number }>(
    'SELECT allowed FROM capability_tier_grants WHERE capability_id = ? AND tier = ?',
    [id, tier],
  );
  return row === undefined || Number(row.allowed) === 1;
}

/**
 * Allow or deny one tier for one capability.
 *
 * @param actor who did it, for the audit timeline. The event is only written when the
 *   effective answer changes, so setting an already-open tier to open stays quiet.
 * @throws CapabilityNotFoundError when the capability has no row.
 */
export function setCapabilityGrant(
  id: CapabilityId,
  tier: UserTier,
  allowed: boolean,
  actor: string,
  now: number = Date.now(),
): void {
  requireCapability(id);
  const before = isCapabilityAllowedForTier(id, tier);
  execute(
    `INSERT INTO capability_tier_grants (capability_id, tier, allowed, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (capability_id, tier)
     DO UPDATE SET allowed = excluded.allowed, updated_at = excluded.updated_at`,
    [id, tier, allowed ? 1 : 0, now],
  );
  if (before === allowed) return;
  appendCapabilityEvent({
    capabilityId: id,
    kind: 'grant_changed',
    detail: `tier ${tier}: ${allowed ? 'allowed' : 'denied'}`,
    actor,
    now,
  });
}
