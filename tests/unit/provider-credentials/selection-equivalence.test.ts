import { describe, expect, it } from 'vitest';
import { orderCredentials, type CredentialStub } from '@/lib/provider-credentials';
import type { CredentialHealth, KeyStrategy } from '@/lib/types';
import { referenceOrderCredentials } from './selection-reference';

const NOW = 1_700_000_000_000;
const HEALTHS: CredentialHealth[] = ['ok', 'ok', 'ok', 'unknown', 'invalid', 'exhausted'];
const STRATEGIES: KeyStrategy[] = ['failover', 'round-robin', 'random'];

/** mulberry32: tiny seeded PRNG so every failure is reproducible from its seed. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)] as T;
}

function buildStub(index: number, random: () => number): CredentialStub {
  const cooling = random() < 0.3;
  const cooldownUntil = cooling
    ? NOW + 1 + Math.floor(random() * 5) * 1000
    : random() < 0.2
      ? NOW - Math.floor(random() * 5) * 1000 // already over: must not count as cooling
      : null;
  return {
    id: `c${index}`,
    // Duplicate positions on purpose: tie-breaks must fall back to input order.
    position: Math.floor(random() * Math.max(1, index / 2)),
    cooldownUntil,
    health: pick(HEALTHS, random),
    consecutiveFailures: Math.floor(random() * 4),
    rpmLimit: random() < 0.3 ? 1 + Math.floor(random() * 10) : random() < 0.1 ? null : undefined,
  };
}

function buildCase(seed: number) {
  const random = seededRandom(seed);
  const size = [0, 1, 2, 3, 8, 40, 120][seed % 7] as number;
  const stubs = Array.from({ length: size }, (_, index) => buildStub(index, random));
  const loads = new Map(stubs.map((entry) => [entry.id, Math.floor(random() * 4) / 2]));
  return {
    stubs,
    strategy: pick(STRATEGIES, random),
    cursor: Math.floor(random() * 500) - 20,
    load: (entry: CredentialStub) => loads.get(entry.id) ?? 0,
  };
}

function idsOf(stubs: readonly CredentialStub[]): string[] {
  return stubs.map((entry) => entry.id);
}

describe('orderCredentials matches the frozen 1912c4d implementation', () => {
  it('produces the same order and normal count on 500 seeded random pools', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const { stubs, strategy, cursor, load } = buildCase(seed);
      const withLoad = seed % 2 === 0;
      const input = { stubs, strategy, cursor, now: NOW, load: withLoad ? load : undefined };
      const expected = referenceOrderCredentials({ ...input, rng: seededRandom(seed) });
      const actual = orderCredentials({ ...input, rng: seededRandom(seed) });
      expect({ seed, ids: idsOf(actual.ordered) }).toEqual({ seed, ids: idsOf(expected.ordered) });
      expect({ seed, normal: actual.normal }).toEqual({ seed, normal: expected.normal });
    }
  });

  it('keeps a cooling-and-invalid key in the cooling tier and an invalid full key in observation', () => {
    const stubs: CredentialStub[] = [
      { id: 'a', position: 0, cooldownUntil: NOW + 5000, health: 'invalid', consecutiveFailures: 2, rpmLimit: 1 },
      { id: 'b', position: 1, cooldownUntil: null, health: 'invalid', consecutiveFailures: 1, rpmLimit: 1 },
      { id: 'c', position: 2, cooldownUntil: null, health: 'ok', consecutiveFailures: 0, rpmLimit: 1 },
      { id: 'd', position: 3, cooldownUntil: null, health: 'ok', consecutiveFailures: 0, rpmLimit: null },
    ];
    const input = { stubs, strategy: 'failover' as const, cursor: 0, now: NOW, load: () => 1 };
    expect(idsOf(orderCredentials(input).ordered)).toEqual(['d', 'c', 'b', 'a']);
    expect(idsOf(referenceOrderCredentials(input).ordered)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('handles the empty pool and a pool where every key is in the same tier', () => {
    expect(orderCredentials({ stubs: [], strategy: 'failover', cursor: 0, now: NOW })).toEqual({
      ordered: [],
      normal: 0,
    });
    const allCooling = Array.from({ length: 5 }, (_, index): CredentialStub => ({
      id: `k${index}`,
      position: index,
      cooldownUntil: NOW + (5 - index) * 1000,
      health: 'ok',
      consecutiveFailures: 0,
    }));
    const input = { stubs: allCooling, strategy: 'random' as const, cursor: 3, now: NOW };
    expect(orderCredentials(input)).toEqual(referenceOrderCredentials(input));
  });
});
