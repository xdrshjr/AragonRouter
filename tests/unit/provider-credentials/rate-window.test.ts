import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute } from '@/lib/db';
import {
  attemptsInWindow,
  clearRateWindow,
  isAtLimit,
  noteAttempt,
  orderCredentials,
  selectCredentialOrder,
  sendWithCredentialPool,
  type CredentialStub,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const NOW = 1_000_000;

function stub(id: string, position: number, extra: Partial<CredentialStub> = {}): CredentialStub {
  return {
    id,
    position,
    cooldownUntil: null,
    health: 'ok',
    consecutiveFailures: 0,
    rpmLimit: null,
    ...extra,
  };
}

beforeEach(() => {
  prepareTestEnv();
  clearRateWindow();
});

describe('rate window', () => {
  it('counts attempts of the last minute and forgets older ones', () => {
    noteAttempt('k', NOW);
    noteAttempt('k', NOW + 10_000);
    expect(attemptsInWindow('k', NOW + 20_000)).toBe(2);
    expect(isAtLimit('k', 2, NOW + 20_000)).toBe(true);
    expect(isAtLimit('k', 3, NOW + 20_000)).toBe(false);
    expect(attemptsInWindow('k', NOW + 65_000)).toBe(1);
    expect(attemptsInWindow('k', NOW + 80_000)).toBe(0);
    expect(attemptsInWindow('unknown', NOW)).toBe(0);
  });

  it('bounds how many keys it tracks', () => {
    for (let index = 0; index < 5200; index += 1) noteAttempt(`key-${index}`, NOW);
    expect(attemptsInWindow('key-0', NOW)).toBe(0);
    expect(attemptsInWindow('key-5199', NOW)).toBe(1);
  });
});

describe('orderCredentials with a soft RPM cap', () => {
  const stubs = [
    stub('capped', 0, { rpmLimit: 1 }),
    stub('normal', 1),
    stub('observed', 2, { health: 'invalid', consecutiveFailures: 1 }),
    stub('cooling', 3, { cooldownUntil: NOW + 10_000 }),
    stub('capped-less', 4, { rpmLimit: 1 }),
  ];
  const base = { stubs, strategy: 'failover' as const, cursor: 0, now: NOW };

  it('places a saturated key after normal and before observation and cooling', () => {
    const load = (s: CredentialStub): number => (s.id === 'capped' ? 3 : s.id === 'capped-less' ? 1 : 0);
    const { ordered, normal } = orderCredentials({ ...base, load });
    expect(ordered.map((s) => s.id)).toEqual([
      'normal',
      'capped-less', // least loaded of the two backed-off keys
      'capped',
      'observed',
      'cooling',
    ]);
    expect(normal).toBe(1);
  });

  it('leaves the order untouched without a load callback or without any cap', () => {
    const plain = orderCredentials(base).ordered.map((s) => s.id);
    expect(plain).toEqual(['capped', 'normal', 'capped-less', 'observed', 'cooling']);
    const uncapped = stubs.map((s) => ({ ...s, rpmLimit: null }));
    const always = () => 5;
    expect(orderCredentials({ ...base, stubs: uncapped, load: always }).ordered).toEqual(
      orderCredentials({ ...base, stubs: uncapped }).ordered,
    );
  });

  it('still serves when every key is saturated', () => {
    const all = [stub('a', 0, { rpmLimit: 1 }), stub('b', 1, { rpmLimit: 1 })];
    const { ordered } = orderCredentials({ ...base, stubs: all, load: () => 2 });
    expect(ordered.map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('selection through the pool', () => {
  it('moves a key behind the others once it used up its minute', async () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    execute('UPDATE provider_credentials SET rpm_limit = 2 WHERE id = ?', [ids[0] as string]);
    const send = vi.fn(async () => new Response('{}', { status: 200 }));
    const run = () =>
      sendWithCredentialPool({
        provider: { id: provider.id, name: 'p', protocol: 'anthropic', baseUrl: 'https://p.test' },
        budget: { remaining: 3 },
        send,
      });
    const now = Date.now();
    expect(selectCredentialOrder(provider.id, now)[0]?.id).toBe(ids[0]);
    await run();
    await run();
    const order = selectCredentialOrder(provider.id, Date.now()).map((s) => s.id);
    expect(order).toEqual([ids[1], ids[2], ids[0]]);
    // A minute later the key is first again (failover strategy).
    expect(selectCredentialOrder(provider.id, Date.now() + 61_000)[0]?.id).toBe(ids[0]);
  });
});
