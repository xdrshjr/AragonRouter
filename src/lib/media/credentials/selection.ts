/**
 * Which credential of an upstream a request tries first (spec §5.11).
 *
 * The ordering itself is `orderCredentials` of the text pool, imported unchanged: four tiers
 * (normal / backoff / observation / cooling), cooling keys reordered and never removed, so a
 * pool that is entirely cooling still serves. This module only feeds it from the capability
 * tables and keeps the round-robin cursor in `capability_providers.key_cursor`.
 */

import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { loadRatio } from '@/lib/provider-credentials/rate-window';
import { orderCredentials } from '@/lib/provider-credentials/selection';
import type { CredentialStub, OrderInput } from '@/lib/provider-credentials/selection';
import type { KeyStrategyName } from '../types';
import { toCredentialStub } from './repository';

interface PoolSettings {
  keyStrategy: KeyStrategyName;
  keyCursor: number;
}

interface StubRow {
  id: string;
  position: number;
  cooldown_until: number | null;
  health: CredentialStub['health'];
  consecutive_failures: number;
  rpm_limit: number | null;
}

/**
 * Enabled, unexpired credentials in priority order. An expired key is treated exactly like
 * a disabled one without touching its `enabled` flag: moving the expiry out brings it back.
 */
function listCandidateStubs(providerId: string, now: number): CredentialStub[] {
  const rows = queryAll<StubRow>(
    `SELECT id, position, cooldown_until, health, consecutive_failures, rpm_limit
       FROM capability_credentials
      WHERE provider_id = ? AND enabled = 1 AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY position ASC, id ASC`,
    [providerId, now],
  );
  return rows.map(toCredentialStub);
}

function readPoolSettings(providerId: string): PoolSettings | null {
  const row = queryOne<{ key_strategy: KeyStrategyName; key_cursor: number }>(
    'SELECT key_strategy, key_cursor FROM capability_providers WHERE id = ?',
    [providerId],
  );
  if (!row) return null;
  return { keyStrategy: row.key_strategy, keyCursor: Number(row.key_cursor) };
}

/** Load callback backed by the per-process sliding window of soft RPM caps. */
function softLoad(now: number): (stub: CredentialStub) => number {
  return (stub) => (typeof stub.rpmLimit === 'number' ? loadRatio(stub.id, stub.rpmLimit, now) : 0);
}

function orderInputFor(
  providerId: string,
  settings: PoolSettings,
  now: number,
  rng?: () => number,
): OrderInput {
  return {
    stubs: listCandidateStubs(providerId, now),
    strategy: settings.keyStrategy,
    cursor: settings.keyCursor,
    now,
    rng,
    load: softLoad(now),
  };
}

/**
 * Read-only preview of the order the next request would try; moves no cursor and writes
 * nothing. An unknown upstream previews as an empty pool.
 */
export function previewCapabilityCredentialOrder(
  providerId: string,
  now: number = Date.now(),
  rng?: () => number,
): CredentialStub[] {
  const settings = readPoolSettings(providerId);
  if (!settings) return [];
  return orderCredentials(orderInputFor(providerId, settings, now, rng)).ordered;
}

/** Re-read the cursor inside the transaction so concurrent callers never share a slot. */
function advanceRoundRobin(providerId: string, now: number): CredentialStub[] {
  const settings = readPoolSettings(providerId);
  if (!settings) return [];
  const { ordered, normal } = orderCredentials(orderInputFor(providerId, settings, now));
  if (normal > 0) {
    execute('UPDATE capability_providers SET key_cursor = ? WHERE id = ?', [
      (settings.keyCursor + 1) % Number.MAX_SAFE_INTEGER,
      providerId,
    ]);
  }
  return ordered;
}

/**
 * Order for one client request. Round-robin advances the upstream's cursor once per request
 * (not per attempt), and only when the normal tier is not empty; the read and the advance
 * share one write transaction. Failover and random read and return: they never queue behind
 * bookkeeping writes.
 */
export function selectCapabilityCredentialOrder(
  providerId: string,
  now: number = Date.now(),
  rng?: () => number,
): CredentialStub[] {
  const settings = readPoolSettings(providerId);
  if (!settings) return [];
  if (settings.keyStrategy !== 'round-robin') {
    return orderCredentials(orderInputFor(providerId, settings, now, rng)).ordered;
  }
  return withTransaction(() => advanceRoundRobin(providerId, now));
}
