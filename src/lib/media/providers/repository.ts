/**
 * Reads and the two small writes of upstream instances (spec §8.3).
 *
 * Creation, edits and deletion are in `crud.ts`; this module is what the gateway, the
 * probes and the admin list share. Rows are returned as stored (snake_case): turning them
 * into a response is `view.ts`'s one job.
 */

import { execute, queryAll, queryOne } from '@/lib/db';
import { CapabilityNotFoundError } from '../errors';
import type { CapabilityId, CapabilityProviderRow, ProbeOutcome } from '../types';
import { summarizePools } from '../credentials/repository';
import type { CapabilityPoolCounts } from '../credentials/repository';

const POSITION_ORDER = 'position ASC, created_at ASC, id ASC';

/** One upstream by id, or `undefined` when it does not exist. */
export function getProvider(id: string): CapabilityProviderRow | undefined {
  return queryOne<CapabilityProviderRow>('SELECT * FROM capability_providers WHERE id = ?', [id]);
}

/**
 * One upstream by id.
 *
 * @throws CapabilityNotFoundError when it does not exist.
 */
export function requireProvider(id: string): CapabilityProviderRow {
  const row = getProvider(id);
  if (!row) throw new CapabilityNotFoundError('upstream not found');
  return row;
}

/** Every upstream (or those of one capability) in console order. */
export function listProviders(capabilityId?: CapabilityId): CapabilityProviderRow[] {
  if (capabilityId === undefined) {
    return queryAll<CapabilityProviderRow>(
      `SELECT * FROM capability_providers ORDER BY capability_id ASC, ${POSITION_ORDER}`,
    );
  }
  return queryAll<CapabilityProviderRow>(
    `SELECT * FROM capability_providers WHERE capability_id = ? ORDER BY ${POSITION_ORDER}`,
    [capabilityId],
  );
}

/** The upstreams a request may try, in priority (position) order. */
export function listEnabledProviders(capabilityId: CapabilityId): CapabilityProviderRow[] {
  return queryAll<CapabilityProviderRow>(
    `SELECT * FROM capability_providers
      WHERE capability_id = ? AND enabled = 1 ORDER BY ${POSITION_ORDER}`,
    [capabilityId],
  );
}

/** How many upstreams a capability holds, enabled or not. */
export function countProviders(capabilityId: CapabilityId): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM capability_providers WHERE capability_id = ?',
    [capabilityId],
  );
  return row ? Number(row.total) : 0;
}

/** True when another upstream of the capability already has this name (case-insensitive). */
export function isProviderNameTaken(
  capabilityId: CapabilityId,
  name: string,
  exceptId?: string,
): boolean {
  const row = queryOne<{ id: string }>(
    `SELECT id FROM capability_providers
      WHERE capability_id = ? AND name = ? COLLATE NOCASE`,
    [capabilityId, name],
  );
  return row !== undefined && row.id !== exceptId;
}

/**
 * The preset parameters of an upstream.
 *
 * `params_json` is written only by this module's own validated writes, so a value that does
 * not parse as an object can only be a hand-edited row; it degrades to "no parameters"
 * (the preset's defaults) instead of failing every list that happens to include the row.
 */
export function parseProviderParams(
  row: Pick<CapabilityProviderRow, 'params_json'>,
): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(row.params_json);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Falls through to the empty object below; see the comment above.
  }
  return {};
}

/**
 * Pool counters of every upstream in one aggregate query (no per-upstream N+1); an upstream
 * with no credential is simply absent from the map.
 */
export function listProviderPoolSummaries(
  now: number = Date.now(),
): Map<string, CapabilityPoolCounts> {
  return summarizePools(now);
}

/** The result of an upstream probe, as stored in `last_test_*`. */
export interface ProviderTestRecord {
  providerId: string;
  outcome: ProbeOutcome;
  latencyMs: number;
  reason?: string | null;
  now?: number;
}

/** Store the result of an upstream probe; it feeds the readiness `degraded` judgement. */
export function touchProviderLastTest(input: ProviderTestRecord): void {
  execute(
    `UPDATE capability_providers
        SET last_test_outcome = ?, last_test_at = ?, last_test_latency_ms = ?,
            last_test_reason = ?
      WHERE id = ?`,
    [
      input.outcome,
      input.now ?? Date.now(),
      input.latencyMs,
      input.reason ?? null,
      input.providerId,
    ],
  );
}

/** The result of a live test, as stored in `last_live_*`. */
export interface ProviderLiveRecord {
  providerId: string;
  ok: boolean;
  now?: number;
}

/** Store the result of a live test (the "tested for real" badge). */
export function setProviderLastLive(input: ProviderLiveRecord): void {
  execute('UPDATE capability_providers SET last_live_ok = ?, last_live_at = ? WHERE id = ?', [
    input.ok ? 1 : 0,
    input.now ?? Date.now(),
    input.providerId,
  ]);
}
