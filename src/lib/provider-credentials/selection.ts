import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import type { CredentialHealth, KeyStrategy } from '@/lib/types';
import { loadRatio } from './rate-window';

/** What the picker needs of a credential: never the ciphertext. */
export interface CredentialStub {
  id: string;
  position: number;
  cooldownUntil: number | null;
  health: CredentialHealth;
  consecutiveFailures: number;
  /** Soft requests-per-minute cap; `null` = none (the pool then orders as before). */
  rpmLimit?: number | null;
}

interface StubRow {
  id: string;
  position: number;
  cooldown_until: number | null;
  health: CredentialHealth;
  consecutive_failures: number;
  rpm_limit: number | null;
}

/**
 * Enabled, unexpired credentials in priority order. An expired key is treated exactly
 * like a disabled one, without touching its `enabled` flag: moving the expiry date out
 * brings it back without any background job.
 */
export function listCandidateStubs(
  providerId: string,
  now: number = Date.now(),
): CredentialStub[] {
  const rows = queryAll<StubRow>(
    `SELECT id, position, cooldown_until, health, consecutive_failures, rpm_limit
       FROM provider_credentials
      WHERE provider_id = ? AND enabled = 1 AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY position ASC, id ASC`,
    [providerId, now],
  );
  return rows.map((row) => ({
    id: row.id,
    position: Number(row.position),
    cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
    health: row.health,
    consecutiveFailures: Number(row.consecutive_failures),
    rpmLimit: row.rpm_limit === null || row.rpm_limit === undefined ? null : Number(row.rpm_limit),
  }));
}

/**
 * Why a pool offered nothing: `expired` when every enabled key is past its expiry, so the
 * operator is told to renew keys rather than to "add one".
 */
export function describeEmptyPool(
  providerId: string,
  now: number = Date.now(),
): 'expired' | 'none' {
  const row = queryOne<{ enabled: number; expired: number }>(
    `SELECT COUNT(*) AS enabled,
            COALESCE(SUM(CASE WHEN expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired
       FROM provider_credentials WHERE provider_id = ? AND enabled = 1`,
    [now, providerId],
  );
  const enabled = row ? Number(row.enabled) : 0;
  return enabled > 0 && Number(row?.expired) === enabled ? 'expired' : 'none';
}

export interface PoolSettings {
  keyStrategy: KeyStrategy;
  keyMaxAttempts: number;
  keyCursor: number;
}

export function readPoolSettings(providerId: string): PoolSettings | null {
  const row = queryOne<{ key_strategy: KeyStrategy; key_max_attempts: number; key_cursor: number }>(
    'SELECT key_strategy, key_max_attempts, key_cursor FROM providers WHERE id = ?',
    [providerId],
  );
  if (!row) return null;
  return {
    keyStrategy: row.key_strategy,
    keyMaxAttempts: Number(row.key_max_attempts),
    keyCursor: Number(row.key_cursor),
  };
}

/** Fisher-Yates with an injectable generator so tests are reproducible. */
export function shuffle<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.min(index, Math.floor(rng() * (index + 1)));
    const held = copy[index] as T;
    copy[index] = copy[swap] as T;
    copy[swap] = held;
  }
  return copy;
}

/** Health values that describe a lasting condition rather than a passing one. */
const PERSISTENT_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted'];

function rotate<T>(items: readonly T[], start: number): T[] {
  if (items.length === 0) return [];
  const offset = ((start % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

export interface OrderInput {
  stubs: readonly CredentialStub[];
  strategy: KeyStrategy;
  cursor: number;
  now: number;
  rng?: () => number;
  /**
   * Share of a key's soft RPM cap already used (1 or more = at the cap). Absent, or for
   * keys without a cap, nothing is held back and the order is the three-tier order.
   */
  load?: (stub: CredentialStub) => number;
}

/**
 * Order candidates in four tiers.
 *
 * 1. **normal** - not cooling and not known-bad; the strategy applies here only.
 * 2. **backoff** - healthy, but at its soft RPM cap. It still beats a key that is known
 *    to be bad or cooling, and the least loaded goes first.
 * 3. **observation** - cooldown over, but the last result was `invalid`/`exhausted`.
 *    These are lasting conditions, so a key stays behind every normal one until a
 *    real success (traffic or a manual test) clears it. Without this tier a pool of
 *    100 dead keys would spend `keyMaxAttempts` on them whenever their cooldowns end.
 * 4. **cooling** - still inside a cooldown, soonest-to-recover first. Cooling keys
 *    are reordered, never removed, so a pool that is entirely cooling still serves.
 */
export function orderCredentials(input: OrderInput): { ordered: CredentialStub[]; normal: number } {
  const { stubs, strategy, cursor, now } = input;
  const cooling = stubs
    .filter((stub) => stub.cooldownUntil !== null && stub.cooldownUntil > now)
    .sort((a, b) => (a.cooldownUntil ?? 0) - (b.cooldownUntil ?? 0) || a.position - b.position);
  const expired = stubs.filter((stub) => !cooling.includes(stub));
  const observation = expired
    .filter((stub) => PERSISTENT_HEALTH.includes(stub.health))
    .sort((a, b) => a.consecutiveFailures - b.consecutiveFailures || a.position - b.position);
  const healthy = expired.filter((stub) => !observation.includes(stub));
  const load = input.load ?? (() => 0);
  const backoff = healthy
    .filter((stub) => typeof stub.rpmLimit === 'number' && load(stub) >= 1)
    .sort((a, b) => load(a) - load(b) || a.position - b.position);
  const normal = healthy.filter((stub) => !backoff.includes(stub));
  const arranged =
    strategy === 'failover'
      ? normal
      : strategy === 'random'
        ? shuffle(normal, input.rng)
        : rotate(normal, cursor);
  return {
    ordered: [...arranged, ...backoff, ...observation, ...cooling],
    normal: normal.length,
  };
}

/** Load callback backed by the per-process sliding window. */
function softLoad(now: number): (stub: CredentialStub) => number {
  return (stub) => (typeof stub.rpmLimit === 'number' ? loadRatio(stub.id, stub.rpmLimit, now) : 0);
}

/** Read-only preview of the order the next request would try; moves no cursor. */
export function previewCredentialOrder(
  providerId: string,
  now: number = Date.now(),
  rng?: () => number,
): CredentialStub[] {
  const settings = readPoolSettings(providerId);
  if (!settings) return [];
  const stubs = listCandidateStubs(providerId, now);
  const { keyStrategy: strategy, keyCursor: cursor } = settings;
  const load = softLoad(now);
  return orderCredentials({ stubs, strategy, cursor, now, rng, load }).ordered;
}

/**
 * Order for one client request. Round-robin advances the provider's cursor once per
 * request (not per attempt), and only when the normal tier is not empty.
 */
export function selectCredentialOrder(
  providerId: string,
  now: number = Date.now(),
  rng?: () => number,
): CredentialStub[] {
  return withTransaction(() => {
    const settings = readPoolSettings(providerId);
    if (!settings) return [];
    const stubs = listCandidateStubs(providerId, now);
    const { ordered, normal } = orderCredentials({
      stubs,
      strategy: settings.keyStrategy,
      cursor: settings.keyCursor,
      now,
      rng,
      load: softLoad(now),
    });
    if (settings.keyStrategy === 'round-robin' && normal > 0) {
      execute('UPDATE providers SET key_cursor = ? WHERE id = ?', [
        (settings.keyCursor + 1) % Number.MAX_SAFE_INTEGER,
        providerId,
      ]);
    }
    return ordered;
  });
}
