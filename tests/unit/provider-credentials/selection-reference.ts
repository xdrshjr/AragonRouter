/**
 * Frozen copy of `orderCredentials` as shipped in 1912c4d (O(n * c) set differences via
 * `Array.includes`). Test-only: the equivalence suite uses it as the oracle that the
 * single-pass rewrite in `selection.ts` must reproduce element for element. Do not
 * "improve" it; if the oracle changes, the equivalence proof is void.
 */
import { shuffle } from '@/lib/provider-credentials/selection';
import type { CredentialStub, OrderInput } from '@/lib/provider-credentials/selection';
import type { CredentialHealth } from '@/lib/types';

const PERSISTENT_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted'];

function rotate<T>(items: readonly T[], start: number): T[] {
  if (items.length === 0) return [];
  const offset = ((start % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

export function referenceOrderCredentials(input: OrderInput): {
  ordered: CredentialStub[];
  normal: number;
} {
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
