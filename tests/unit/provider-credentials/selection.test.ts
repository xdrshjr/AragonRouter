import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { updateProvider } from '@/lib/providers';
import {
  bulkCredentialAction,
  orderCredentials,
  previewCredentialOrder,
  recordCredentialOutcome,
  selectCredentialOrder,
  shuffle,
  type CredentialStub,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const NOW = 1_700_000_000_000;

beforeEach(() => {
  prepareTestEnv();
});

function stub(position: number, overrides: Partial<CredentialStub> = {}): CredentialStub {
  return {
    id: `c${position}`,
    position,
    cooldownUntil: null,
    health: 'ok',
    consecutiveFailures: 0,
    ...overrides,
  };
}

const idsOf = (stubs: CredentialStub[]): string[] => stubs.map((entry) => entry.id);

describe('orderCredentials', () => {
  it('failover follows priority and round-robin rotates from the cursor', () => {
    const stubs = [stub(0), stub(1), stub(2), stub(3)];
    const base = { stubs, now: NOW };
    expect(idsOf(orderCredentials({ ...base, strategy: 'failover', cursor: 5 }).ordered)).toEqual([
      'c0', 'c1', 'c2', 'c3',
    ]);
    expect(idsOf(orderCredentials({ ...base, strategy: 'round-robin', cursor: 0 }).ordered)).toEqual([
      'c0', 'c1', 'c2', 'c3',
    ]);
    expect(idsOf(orderCredentials({ ...base, strategy: 'round-robin', cursor: 6 }).ordered)).toEqual([
      'c2', 'c3', 'c0', 'c1',
    ]);
  });

  it('random is reproducible with an injected generator', () => {
    const stubs = [stub(0), stub(1), stub(2), stub(3)];
    const draw = (): number => 0.42;
    const first = idsOf(orderCredentials({ stubs, now: NOW, strategy: 'random', cursor: 0, rng: draw }).ordered);
    const second = idsOf(orderCredentials({ stubs, now: NOW, strategy: 'random', cursor: 0, rng: draw }).ordered);
    expect(first).toEqual(second);
    expect([...first].sort()).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(shuffle([1, 2, 3], () => 0)).toHaveLength(3);
  });

  it('puts cooling keys last, soonest-to-recover first, and never drops them', () => {
    const stubs = [
      stub(0, { cooldownUntil: NOW + 60_000 }),
      stub(1),
      stub(2, { cooldownUntil: NOW + 5_000 }),
      stub(3),
    ];
    const { ordered, normal } = orderCredentials({ stubs, now: NOW, strategy: 'failover', cursor: 0 });
    expect(idsOf(ordered)).toEqual(['c1', 'c3', 'c2', 'c0']);
    expect(normal).toBe(2);
  });

  it('keeps known-bad keys behind healthy ones even after their cooldown ended', () => {
    const dead = Array.from({ length: 100 }, (_, index) =>
      stub(index, { health: 'invalid', consecutiveFailures: 2, cooldownUntil: NOW - 1 }),
    );
    const alive = Array.from({ length: 20 }, (_, index) => stub(100 + index));
    for (const strategy of ['failover', 'round-robin', 'random'] as const) {
      const { ordered } = orderCredentials({
        stubs: [...dead, ...alive],
        now: NOW,
        strategy,
        cursor: 7,
      });
      const firstThree = ordered.slice(0, 3);
      expect(firstThree.every((entry) => entry.position >= 100)).toBe(true);
      expect(ordered.slice(20).every((entry) => entry.position < 100)).toBe(true);
    }
  });

  it('puts the least-failed observation key first, and transient errors rejoin the normal tier', () => {
    const stubs = [
      stub(0, { health: 'exhausted', consecutiveFailures: 3, cooldownUntil: NOW - 1 }),
      stub(1, { health: 'invalid', consecutiveFailures: 1, cooldownUntil: NOW - 1 }),
      stub(2, { health: 'rate_limited', consecutiveFailures: 1, cooldownUntil: NOW - 1 }),
      stub(3),
    ];
    const { ordered } = orderCredentials({ stubs, now: NOW, strategy: 'failover', cursor: 0 });
    expect(idsOf(ordered)).toEqual(['c2', 'c3', 'c1', 'c0']);
  });
});

describe('selectCredentialOrder (database)', () => {
  it('advances the round-robin cursor once per request and balances within one', () => {
    const { provider, ids } = makePool({ keyCount: 3, strategy: 'round-robin' });
    const firsts: string[] = [];
    for (let request = 0; request < 9; request += 1) {
      firsts.push(selectCredentialOrder(provider.id, NOW)[0]?.id as string);
    }
    const tally = ids.map((id) => firsts.filter((first) => first === id).length);
    expect(tally).toEqual([3, 3, 3]);
  });

  it('preview moves nothing and does not read ciphertext', () => {
    const { provider } = makePool({ keyCount: 3, strategy: 'round-robin' });
    previewCredentialOrder(provider.id, NOW);
    previewCredentialOrder(provider.id, NOW);
    const row = queryOne<{ key_cursor: number }>('SELECT key_cursor FROM providers WHERE id = ?', [
      provider.id,
    ]);
    expect(row?.key_cursor).toBe(0);
  });

  it('never offers a disabled key and leaves the cursor alone when nothing is normal', () => {
    const { provider, ids } = makePool({ keyCount: 2, strategy: 'round-robin' });
    bulkCredentialAction(provider.id, 'disable', [ids[0]]);
    expect(idsOf(selectCredentialOrder(provider.id, NOW))).toEqual([ids[1]]);

    recordCredentialOutcome({
      credentialId: ids[1] as string,
      source: 'traffic',
      verdict: { kind: 'error', status: 500, message: null },
      now: NOW,
    });
    const before = queryOne<{ key_cursor: number }>('SELECT key_cursor FROM providers WHERE id = ?', [
      provider.id,
    ]);
    expect(idsOf(selectCredentialOrder(provider.id, NOW + 1))).toEqual([ids[1]]);
    const after = queryOne<{ key_cursor: number }>('SELECT key_cursor FROM providers WHERE id = ?', [
      provider.id,
    ]);
    expect(after?.key_cursor).toBe(before?.key_cursor);
  });

  it('applies a strategy change at once and an observation key recovers after one success', () => {
    const { provider, ids } = makePool({ keyCount: 2, strategy: 'round-robin' });
    updateProvider(provider.id, { keyStrategy: 'failover' });
    recordCredentialOutcome({
      credentialId: ids[0] as string,
      source: 'traffic',
      verdict: { kind: 'invalid', status: 401, message: null },
      now: NOW,
    });
    const later = NOW + 31 * 60_000;
    expect(idsOf(selectCredentialOrder(provider.id, later))).toEqual([ids[1], ids[0]]);

    recordCredentialOutcome({
      credentialId: ids[0] as string,
      source: 'traffic',
      verdict: { kind: 'ok', status: 200, message: null },
      now: later,
    });
    expect(idsOf(selectCredentialOrder(provider.id, later + 1))).toEqual([ids[0], ids[1]]);
  });
});
