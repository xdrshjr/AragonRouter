import { newId, seal } from '@/lib/crypto';
import { execute, queryAll, withTransaction } from '@/lib/db';
import { reloadCoreConfigAfterChange } from '@/lib/egress/core/process';
import { getEgressCoreMode, isAirportPrivateAllowed } from '@/lib/env';
import { invalidateNodeAgent } from '@/lib/egress/dialer/agent';
import { assertSubscriptionUrl } from '@/lib/egress/subscribe/fetch';
import type { AirportPublic } from '@/lib/types';
import { airportHealthSummaries } from './stats';
import {
  AirportNotFoundError,
  countAirports,
  findAirportByName,
  getAirportRow,
  listAirportRows,
  parseAirportLimit,
  requireAirportRow,
  sealSubscriptionUrl,
  toAirportPublic,
  type AirportRow,
  type ListAirportsOptions,
} from './repository';
import {
  AirportValidationError,
  normalizeAirportName,
  normalizeSyncInterval,
} from '@/lib/egress/nodes/validation';

/**
 * Airport CRUD.
 *
 * Two rules from the design are enforced here rather than in the route:
 *  - the name is unique **case-insensitively**, checked first for a human message and then
 *    guaranteed by the unique index (the pre-check alone loses a concurrent race);
 *  - deleting an airport removes every child row **explicitly** inside one transaction,
 *    because `PRAGMA foreign_keys` is applied best-effort and a dangling
 *    `provider_egress_airports` row would point at nothing.
 */

export { AirportValidationError };

export interface CreateAirportInput {
  name: string;
  subscriptionUrl: string;
  autoSync?: boolean;
  syncIntervalMin?: number;
  enabled?: boolean;
}

export interface UpdateAirportInput {
  name?: string;
  /** Omitted = keep the stored URL (never re-encrypt an unchanged secret). */
  subscriptionUrl?: string;
  enabled?: boolean;
  autoSync?: boolean;
  syncIntervalMin?: number;
}

function assertNameFree(name: string, exceptId?: string): void {
  const existing = findAirportByName(name);
  if (existing && existing.id !== exceptId) {
    throw new AirportValidationError('an airport with that name already exists');
  }
}

function assertUniqueConstraint(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('UNIQUE constraint failed')) {
    throw new AirportValidationError('an airport with that name already exists');
  }
  throw error;
}

/** Validate a subscription URL at the boundary; the fetch path re-checks it anyway. */
function validateSubscriptionUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new AirportValidationError('subscriptionUrl is required');
  }
  try {
    assertSubscriptionUrl(raw.trim(), isAirportPrivateAllowed());
  } catch (error) {
    throw new AirportValidationError(error instanceof Error ? error.message : 'invalid URL');
  }
  return raw.trim();
}

function toPublic(row: AirportRow): AirportPublic {
  const summary = airportHealthSummaries([row.id]).get(row.id);
  return toAirportPublic(row, summary ?? {
    nodes: 0,
    healthy: 0,
    degraded: 0,
    failing: 0,
    unsupported: 0,
    cooling: 0,
  });
}

/** Create one airport; the caller may sync it immediately afterwards. */
export function createAirport(input: CreateAirportInput, now: number = Date.now()): AirportPublic {
  const name = normalizeAirportName(input.name);
  const url = validateSubscriptionUrl(input.subscriptionUrl);
  const syncIntervalMin = normalizeSyncInterval(input.syncIntervalMin);
  assertNameFree(name);
  const sealed = sealSubscriptionUrl(url);
  const id = newId();
  try {
    execute(
      `INSERT INTO airports
         (id, name, subscription_url_enc, subscription_url_hint, enabled, auto_sync,
          sync_interval_min, last_sync_at, last_sync_status, last_sync_error, last_sync_run_id,
          node_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?)`,
      [
        id,
        name,
        sealed.enc,
        sealed.hint,
        input.enabled === false ? 0 : 1,
        input.autoSync === false ? 0 : 1,
        syncIntervalMin,
        now,
        now,
      ],
    );
  } catch (error) {
    assertUniqueConstraint(error);
  }
  return toPublic(requireAirportRow(id));
}

/** One airport as the console sees it; a missing id answers 404 at the route layer. */
export function getAirport(id: string): AirportPublic {
  return toPublic(requireAirportRow(id));
}

export interface ListAirportsResult {
  data: AirportPublic[];
  nextCursor: string | null;
}

export function listAirports(options: ListAirportsOptions = {}): ListAirportsResult {
  const { rows, nextCursor } = listAirportRows({
    ...options,
    limit: parseAirportLimit(options.limit),
  });
  const summaries = airportHealthSummaries(rows.map((row) => row.id));
  return {
    data: rows.map((row) =>
      toAirportPublic(
        row,
        summaries.get(row.id) ?? {
          nodes: 0,
          healthy: 0,
          degraded: 0,
          failing: 0,
          unsupported: 0,
          cooling: 0,
        },
      ),
    ),
    nextCursor,
  };
}

/**
 * Patch one airport.
 *
 * A missing `subscriptionUrl` keeps the stored ciphertext: re-sealing an unchanged secret on
 * every save would make the value change on each edit for no reason (and looks like a leak in
 * the audit trail).
 */
export function updateAirport(
  id: string,
  patch: UpdateAirportInput,
  now: number = Date.now(),
): AirportPublic {
  const row = requireAirportRow(id);
  const sets: string[] = [];
  const params: (string | number)[] = [];
  if (patch.name !== undefined) {
    const name = normalizeAirportName(patch.name);
    assertNameFree(name, id);
    sets.push('name = ?');
    params.push(name);
  }
  if (patch.subscriptionUrl !== undefined) {
    const url = validateSubscriptionUrl(patch.subscriptionUrl);
    const sealed = sealSubscriptionUrl(url);
    sets.push('subscription_url_enc = ?', 'subscription_url_hint = ?');
    params.push(sealed.enc, sealed.hint);
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.autoSync !== undefined) {
    sets.push('auto_sync = ?');
    params.push(patch.autoSync ? 1 : 0);
  }
  if (patch.syncIntervalMin !== undefined) {
    sets.push('sync_interval_min = ?');
    params.push(normalizeSyncInterval(patch.syncIntervalMin));
  }
  if (sets.length > 0) {
    sets.push('updated_at = ?');
    params.push(now, id);
    try {
      execute(`UPDATE airports SET ${sets.join(', ')} WHERE id = ?`, params);
    } catch (error) {
      assertUniqueConstraint(error);
    }
    if (patch.enabled !== undefined) {
      invalidateAirportAgents(id);
      void reloadCoreConfigAfterChange('an airport was enabled or disabled').catch(() => false);
    }
  }
  void row;
  return toPublic(requireAirportRow(id));
}

/**
 * Delete one airport and everything that belongs to it.
 *
 * The explicit deletes are the point: with `PRAGMA foreign_keys` silently failing on some
 * builds, relying on `ON DELETE CASCADE` alone would leave provider bindings pointing at a
 * name that no longer exists.
 */
export function deleteAirport(id: string): void {
  requireAirportRow(id);
  withTransaction(() => {
    execute(
      `UPDATE provider_egress SET pinned_node_id = NULL, updated_at = ?
        WHERE pinned_node_id IN (SELECT id FROM airport_nodes WHERE airport_id = ?)`,
      [Date.now(), id],
    );
    execute('DELETE FROM provider_egress_airports WHERE airport_id = ?', [id]);
    // The capability plane (media upstreams) binds airports the same way and needs the same
    // explicit cleanup: its foreign keys are declared, but not relied upon (spec RV-8).
    execute(
      `UPDATE capability_provider_egress SET pinned_node_id = NULL, updated_at = ?
        WHERE pinned_node_id IN (SELECT id FROM airport_nodes WHERE airport_id = ?)`,
      [Date.now(), id],
    );
    execute('DELETE FROM capability_provider_egress_airports WHERE airport_id = ?', [id]);
    execute('DELETE FROM airport_cursor WHERE airport_id = ?', [id]);
    execute('DELETE FROM airport_sync_runs WHERE airport_id = ?', [id]);
    execute('DELETE FROM airport_nodes WHERE airport_id = ?', [id]);
    execute('DELETE FROM airports WHERE id = ?', [id]);
  });
  invalidateAirportAgents(id);
  if (getEgressCoreMode() === 'mihomo') {
    void reloadCoreConfigAfterChange('an airport was removed').catch(() => false);
  }
}

/**
 * Drop the cached agents of one airport's nodes.
 *
 * Per node on purpose: {@link resetNodeAgents} closes the sockets still carrying streaming
 * responses, so one admin edit would interrupt every answer in flight in this process.
 */
function invalidateAirportAgents(airportId: string): void {
  const rows = queryAll<{ id: string }>(
    'SELECT id FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  for (const row of rows) invalidateNodeAgent(row.id);
}

/** Used by the route to turn "no such airport" into a 404 without a second query. */
export function airportExists(id: string): boolean {
  return getAirportRow(id) !== undefined;
}

export function countAllAirports(): number {
  return countAirports();
}

export { AirportNotFoundError, seal };
