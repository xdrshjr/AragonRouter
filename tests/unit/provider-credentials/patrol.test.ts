import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { getProvider, updateProvider } from '@/lib/providers';
import {
  PATROL_BATCH,
  PATROL_SWEEP_SLOTS,
  getCredential,
  listCredentialEvents,
  pickPatrolTargets,
  recordCredentialOutcome,
  runPatrolNow,
  runPatrolTick,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const MIN = 60_000;
const T0 = Date.now();

type FetchSpy = typeof fetch & ReturnType<typeof vi.fn>;

function answering(status: number): FetchSpy {
  return vi.fn(
    async () => new Response(status === 200 ? '{"data":[]}' : 'no', { status }),
  ) as unknown as FetchSpy;
}

function enablePatrol(providerId: string, extra: Record<string, unknown> = {}): void {
  updateProvider(providerId, { patrolEnabled: true, patrolIntervalMin: 5, ...extra });
}

function setHealth(ids: string[], health: string, checkedAt: number | null): void {
  ids.forEach((id, index) => {
    execute('UPDATE provider_credentials SET health = ?, last_checked_at = ? WHERE id = ?', [
      health,
      checkedAt === null ? null : checkedAt + index,
      id,
    ]);
  });
}

beforeEach(() => {
  prepareTestEnv();
  // The patrol's own switch: these cases count upstream calls per key, so they run the
  // connectivity leg only (option ① of `spec.md` §8.3(c)). The two-leg pairing has its own
  // case below (AC-12).
  process.env.CREDENTIAL_PATROL_INFERENCE = 'off';
});

describe('pickPatrolTargets', () => {
  it('keeps a sweep quota when many dead keys wait for review', () => {
    const { provider, ids } = makePool({ keyCount: 120 });
    setHealth(ids.slice(0, 100), 'invalid', T0 - 3_000_000);
    setHealth(ids.slice(100), 'ok', T0 - 2_000_000);
    const picked = pickPatrolTargets(provider.id, T0);
    expect(picked).toHaveLength(PATROL_BATCH);
    const review = picked.filter((id) => ids.indexOf(id) < 100);
    const sweep = picked.filter((id) => ids.indexOf(id) >= 100);
    expect(review).toHaveLength(PATROL_BATCH - PATROL_SWEEP_SLOTS);
    expect(sweep).toHaveLength(PATROL_SWEEP_SLOTS);
  });

  it('hands unused review slots to the sweep, and checks never-tested keys first', () => {
    const { provider, ids } = makePool({ keyCount: 14 });
    setHealth(ids.slice(0, 2), 'invalid', T0 - 1_000_000);
    setHealth(ids.slice(2, 8), 'ok', T0 - 500_000);
    const picked = pickPatrolTargets(provider.id, T0);
    expect(picked).toHaveLength(PATROL_BATCH);
    // 2 review + 8 sweep: the six never-checked ('unknown') keys lead the sweep.
    expect(picked.filter((id) => ids.indexOf(id) < 2)).toHaveLength(2);
    expect(picked.slice(2, 8).every((id) => ids.indexOf(id) >= 8)).toBe(true);
  });

  it('skips keys that are cooling, expired, disabled or being tested', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    execute('UPDATE provider_credentials SET cooldown_until = ? WHERE id = ?', [T0 + MIN, ids[0] as string]);
    execute('UPDATE provider_credentials SET expires_at = ? WHERE id = ?', [T0 - 1, ids[1] as string]);
    execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [ids[2] as string]);
    expect(pickPatrolTargets(provider.id, T0)).toEqual([ids[3]]);
  });
});

describe('runPatrolTick', () => {
  it('probes nothing for a provider without the switch, or before it is due', async () => {
    const { provider } = makePool({ keyCount: 3 });
    const fetchImpl = answering(200);
    await runPatrolTick({ now: T0, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();

    enablePatrol(provider.id);
    await runPatrolTick({ now: T0, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await runPatrolTick({ now: T0 + 2 * MIN, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await runPatrolTick({ now: T0 + 6 * MIN, fetchImpl });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(3);
  });

  it('checks at most one batch per round and records the summary', async () => {
    const { provider } = makePool({ keyCount: 25 });
    enablePatrol(provider.id);
    const fetchImpl = answering(200);
    const summaries = await runPatrolTick({ now: T0, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(PATROL_BATCH);
    expect(summaries.get(provider.id)).toMatchObject({ checked: 10, ok: 10, failed: 0 });
    const stored = getProvider(provider.id)?.patrol;
    expect(stored?.lastSummary).toMatchObject({ checked: 10, ok: 10 });
    expect(stored?.lastRunAt).not.toBeNull();
  });

  it('never has more than three probes in flight across providers', async () => {
    const first = makePool({ keyCount: 8, name: 'one', baseUrl: 'https://one.test' });
    const second = makePool({
      keyCount: 8,
      name: 'two',
      baseUrl: 'https://two.test',
      keys: Array.from({ length: 8 }, (_, index) => `sk-two-secret-${index}-abcdefghij`),
    });
    enablePatrol(first.provider.id);
    enablePatrol(second.provider.id);
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response('{"data":[]}', { status: 200 });
    }) as unknown as typeof fetch;
    await runPatrolTick({ now: T0, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(16);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it('lets only one of two concurrent ticks claim a provider', async () => {
    const { provider } = makePool({ keyCount: 5 });
    enablePatrol(provider.id);
    const fetchImpl = answering(200);
    await Promise.all([runPatrolTick({ now: T0, fetchImpl }), runPatrolTick({ now: T0, fetchImpl })]);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it('leaves the rest for the next round when the time budget is spent', async () => {
    const { provider } = makePool({ keyCount: 5 });
    enablePatrol(provider.id);
    const fetchImpl = answering(200);
    const summaries = await runPatrolTick({ now: T0, fetchImpl, budgetMs: -1 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(summaries.get(provider.id)).toMatchObject({ checked: 0, partial: true });
    // The claim already moved the clock: the next heartbeat does not start over at once.
    await runPatrolTick({ now: T0 + MIN, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('survives a key that is deleted or disabled before its turn', async () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    enablePatrol(provider.id);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        execute('DELETE FROM provider_credentials WHERE id = ?', [ids[1] as string]);
        execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [ids[2] as string]);
      }
      return new Response('{"data":[]}', { status: 200 });
    }) as unknown as typeof fetch;
    const summaries = await runPatrolTick({ now: T0, fetchImpl, concurrency: 1 });
    expect(calls).toBe(1);
    expect(summaries.get(provider.id)?.checked).toBe(1);
  });
});

describe('auto-disable', () => {
  it('disables a key after N consecutive invalid checks and writes an event', async () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    enablePatrol(provider.id, { autoDisableAfter: 3 });
    const fetchImpl = answering(401);
    for (let round = 0; round < 3; round += 1) {
      // Past the invalid cooldown (5 min, then 30 min) and the 5 minute interval.
      await runPatrolTick({ now: T0 + round * 40 * MIN, fetchImpl });
    }
    expect(getCredential(provider.id, ids[0] as string)?.enabled).toBe(false);
    const events = listCredentialEvents({ providerId: provider.id }, { kind: 'auto_disabled' });
    expect(events.data).toHaveLength(1);
    expect(events.data[0]).toMatchObject({ actor: 'system:patrol' });
  });

  it('resets the streak on any success, and only invalid counts', async () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    enablePatrol(provider.id, { autoDisableAfter: 3 });
    await runPatrolTick({ now: T0, fetchImpl: answering(401) });
    await runPatrolTick({ now: T0 + 40 * MIN, fetchImpl: answering(401) });
    await runPatrolTick({ now: T0 + 80 * MIN, fetchImpl: answering(200) });
    const streak = () =>
      queryOne<{ patrol_invalid_streak: number }>(
        'SELECT patrol_invalid_streak FROM provider_credentials WHERE id = ?',
        [id],
      )?.patrol_invalid_streak;
    expect(streak()).toBe(0);
    await runPatrolTick({ now: T0 + 120 * MIN, fetchImpl: answering(401) });
    await runPatrolTick({ now: T0 + 160 * MIN, fetchImpl: answering(500) });
    expect(streak()).toBe(0);
    expect(getCredential(provider.id, id)?.enabled).toBe(true);
  });

  it('does not count live-traffic 401s: two of them plus one patrol invalid keep the key', async () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    enablePatrol(provider.id, { autoDisableAfter: 3 });
    const bad = { kind: 'invalid', status: 401, message: 'no' } as const;
    recordCredentialOutcome({ credentialId: id, verdict: bad, source: 'traffic', now: T0 - 90 * MIN });
    recordCredentialOutcome({ credentialId: id, verdict: bad, source: 'traffic', now: T0 - 80 * MIN });
    expect(getCredential(provider.id, id)?.consecutiveFailures).toBe(2);
    await runPatrolTick({ now: T0, fetchImpl: answering(401) });
    const row = queryOne<{ patrol_invalid_streak: number }>(
      'SELECT patrol_invalid_streak FROM provider_credentials WHERE id = ?',
      [id],
    );
    expect(row?.patrol_invalid_streak).toBe(1);
    expect(getCredential(provider.id, id)?.enabled).toBe(true);
  });

  it('never disables when auto-disable is off', async () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    enablePatrol(provider.id);
    for (let round = 0; round < 4; round += 1) {
      await runPatrolTick({ now: T0 + round * 40 * MIN, fetchImpl: answering(401) });
    }
    expect(getCredential(provider.id, ids[0] as string)?.enabled).toBe(true);
  });
});

describe('providers without /v1/models', () => {
  it('writes the provider off after a fully inconclusive round, until someone asks again', async () => {
    const { provider } = makePool({ keyCount: 4 });
    enablePatrol(provider.id);
    const missing = answering(404);
    await runPatrolTick({ now: T0, fetchImpl: missing });
    expect(getProvider(provider.id)?.patrol.lastSummary).toMatchObject({
      checked: 4,
      inconclusive: 4,
      unsupported: true,
    });
    await runPatrolTick({ now: T0 + 60 * MIN, fetchImpl: missing });
    expect(missing).toHaveBeenCalledTimes(4);

    // "Run patrol now" retries, and a good answer lifts the verdict.
    const summary = await runPatrolNow(provider.id, { fetchImpl: answering(200) });
    expect(summary).toMatchObject({ ok: 4 });
    expect(summary.unsupported).toBeUndefined();
    expect(getProvider(provider.id)?.patrol.lastSummary?.unsupported).toBeUndefined();
  });

  it('does not write off a provider on fewer than three inconclusive answers', async () => {
    const { provider } = makePool({ keyCount: 2 });
    enablePatrol(provider.id);
    await runPatrolTick({ now: T0, fetchImpl: answering(404) });
    expect(getProvider(provider.id)?.patrol.lastSummary?.unsupported).toBeUndefined();
  });

  it('clears the verdict when the address changes', async () => {
    const { provider } = makePool({ keyCount: 3 });
    enablePatrol(provider.id);
    await runPatrolTick({ now: T0, fetchImpl: answering(404) });
    expect(getProvider(provider.id)?.patrol.lastSummary?.unsupported).toBe(true);
    updateProvider(provider.id, { baseUrl: 'https://elsewhere.test' });
    expect(getProvider(provider.id)?.patrol.lastSummary).toBeNull();
  });
});

describe('runPatrolNow', () => {
  it('ignores the switch and the interval, and refuses a provider that is already running', async () => {
    const { provider } = makePool({ keyCount: 2 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = vi.fn(async () => {
      await gate;
      return new Response('{"data":[]}', { status: 200 });
    }) as unknown as typeof fetch;
    const first = runPatrolNow(provider.id, { fetchImpl: slow, now: T0 });
    await expect(runPatrolNow(provider.id, { fetchImpl: slow })).rejects.toThrow(/already running/);
    release();
    expect(await first).toMatchObject({ checked: 2, ok: 2 });
    await expect(runPatrolNow('missing')).rejects.toThrow(/not found/);
  });
});

describe('the real-call leg of a patrol probe', () => {
  it('makes one upstream call per key when the patrol switch is off, two when it is on (AC-12)', async () => {
    const { provider } = makePool({ keyCount: 2 });
    enablePatrol(provider.id);

    const connectivityOnly = answering(200);
    await runPatrolTick({ now: T0, fetchImpl: connectivityOnly });
    expect(connectivityOnly).toHaveBeenCalledTimes(2);

    // The master switch has to be on as well: the patrol switch only narrows it.
    delete process.env.CREDENTIAL_PROBE_INFERENCE;
    process.env.CREDENTIAL_PATROL_INFERENCE = 'on';
    const withRealCall = answering(200);
    await runPatrolTick({ now: T0 + 60 * MIN, fetchImpl: withRealCall });
    expect(withRealCall).toHaveBeenCalledTimes(4);
  });

  it('stays on connectivity only while the master switch is off', async () => {
    const { provider } = makePool({ keyCount: 2 });
    enablePatrol(provider.id);
    process.env.CREDENTIAL_PROBE_INFERENCE = 'off';
    process.env.CREDENTIAL_PATROL_INFERENCE = 'on';
    const fetchImpl = answering(200);
    await runPatrolTick({ now: T0, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
