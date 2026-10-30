import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import type { CredentialHealth, KeyStrategy } from '@/lib/types';

/** What the picker needs of a credential: never the ciphertext. */
export interface CredentialStub {
  id: string;
  position: number;
  cooldownUntil: number | null;
  health: CredentialHealth;
  consecutiveFailures: number;
}

interface StubRow {
  id: string;
  position: number;
  cooldown_until: number | null;
  health: CredentialHealth;
  consecutive_failures: number;
}

export function listCandidateStubs(providerId: string): CredentialStub[] {
  const rows = queryAll<StubRow>(
    `SELECT id, position, cooldown_until, health, consecutive_failures
       FROM provider_credentials
      WHERE provider_id = ? AND enabled = 1
      ORDER BY position ASC, id ASC`,
    [providerId],
  );
  return rows.map((row) => ({
    id: row.id,
    position: Number(row.position),
    cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
    health: row.health,
    consecutiveFailures: Number(row.consecutive_failures),
  }));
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
}

/**
 * Order candidates in three tiers.
 *
 * 1. **normal** - not cooling and not known-bad; the strategy applies here only.
 * 2. **observation** - cooldown over, but the last result was `invalid`/`exhausted`.
 *    These are lasting conditions, so a key stays behind every normal one until a
 *    real success (traffic or a manual test) clears it. Without this tier a pool of
 *    100 dead keys would spend `keyMaxAttempts` on them whenever their cooldowns end.
 * 3. **cooling** - still inside a cooldown, soonest-to-recover first. Cooling keys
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
  const normal = expired.filter((stub) => !observation.includes(stub));
  const arranged =
    strategy === 'failover'
      ? normal
      : strategy === 'random'
        ? shuffle(normal, input.rng)
        : rotate(normal, cursor);
  return { ordered: [...arranged, ...observation, ...cooling], normal: normal.length };
}

/** Read-only preview of the order the next request would try; moves no cursor. */
export function previewCredentialOrder(
  providerId: string,
  now: number = Date.now(),
  rng?: () => number,
): CredentialStub[] {
  const settings = readPoolSettings(providerId);
  if (!settings) return [];
  const stubs = listCandidateStubs(providerId);
  const { keyStrategy: strategy, keyCursor: cursor } = settings;
  return orderCredentials({ stubs, strategy, cursor, now, rng }).ordered;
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
    const stubs = listCandidateStubs(providerId);
    const { ordered, normal } = orderCredentials({
      stubs,
      strategy: settings.keyStrategy,
      cursor: settings.keyCursor,
      now,
      rng,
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
