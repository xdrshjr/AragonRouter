import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALERTS_PER_BEAT,
  AUTO_DISABLED_CURSOR_KEY,
  evaluateAlerts,
  resetAlertStateForTests,
} from '@/lib/alerts/evaluator';
import { saveWebhook } from '@/lib/alerts/webhook-config';
import type { TransportRequest } from '@/lib/alerts/webhook-delivery';
import { execute, getDb, queryAll, queryOne } from '@/lib/db';
import { appendCredentialEvent } from '@/lib/provider-credentials';
import {
  startPatrolScheduler,
  stopPatrolScheduler,
} from '@/lib/provider-credentials/patrol-scheduler';
import { readSetting } from '@/lib/settings';
import { prepareTestEnv } from '../test-helpers';
import { makePool, type PoolFixture } from '../provider-credentials/fixtures';

const MIN = 60_000;
const T0 = 1_800_000_000_000;
const ALL_EVENTS = ['pool.low', 'pool.depleted', 'pool.recovered', 'credential.auto_disabled'];

interface Hook {
  status: number | (() => Promise<never>);
  sent: Array<{ event: string; body: Record<string, unknown>; request: TransportRequest }>;
  transport: (request: TransportRequest) => Promise<{ status: number }>;
}

function hook(status: Hook['status'] = 200): Hook {
  const state: Hook = {
    status,
    sent: [],
    transport: async (request) => {
      const body = JSON.parse(request.body) as Record<string, unknown>;
      state.sent.push({ event: String(body.event), body, request });
      if (typeof state.status === 'function') return state.status();
      return { status: state.status };
    },
  };
  return state;
}

const run = (now: number, receiver: Hook) =>
  evaluateAlerts({ now, transport: receiver.transport, allowPrivate: false });

/** Make exactly `usable` of the pool's keys usable; the rest are marked invalid. */
function setUsable(pool: PoolFixture, usable: number): void {
  pool.ids.forEach((id, index) => {
    const health = index < usable ? 'ok' : 'invalid';
    execute('UPDATE provider_credentials SET health = ? WHERE id = ?', [health, id]);
  });
}

function providerRow(id: string) {
  return queryOne<{ alert_level: string; alert_notified_at: number | null; alert_failures: number }>(
    'SELECT alert_level, alert_notified_at, alert_failures FROM providers WHERE id = ?',
    [id],
  ) as { alert_level: string; alert_notified_at: number | null; alert_failures: number };
}

const poolEvents = (kind: string): number =>
  Number(
    queryOne<{ n: number }>(
      "SELECT COUNT(*) AS n FROM credential_events WHERE credential_id = '' AND kind = ?",
      [kind],
    )?.n,
  );

function configure(events: string[] = ALL_EVENTS): void {
  saveWebhook({ url: 'https://hooks.example.com/a', secret: 'whsec-12345678', events });
}

beforeEach(() => {
  prepareTestEnv();
  resetAlertStateForTests();
  stopPatrolScheduler();
});

describe('evaluateAlerts: configuration', () => {
  it('does not even look at providers while no webhook is configured', async () => {
    makePool({ keyCount: 3 });
    const prepare = vi.spyOn(getDb(), 'prepare');
    const receiver = hook();
    await run(T0, receiver);
    const touchedProviders = prepare.mock.calls.filter(([sql]) => /FROM providers/i.test(String(sql)));
    prepare.mockRestore();
    expect(touchedProviders).toHaveLength(0);
    expect(receiver.sent).toHaveLength(0);
  });

  it('is switched off completely by POOL_ALERTS=off', async () => {
    vi.stubEnv('POOL_ALERTS', 'off');
    configure();
    const pool = makePool({ keyCount: 10 });
    setUsable(pool, 0);
    const receiver = hook();
    await run(T0, receiver);
    vi.unstubAllEnvs();
    expect(receiver.sent).toHaveLength(0);
  });
});

describe('evaluateAlerts: level changes', () => {
  it('notifies once when a pool goes low, not again while it stays low', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    const receiver = hook();
    await run(T0, receiver);
    expect(receiver.sent).toHaveLength(0); // healthy pool: nothing to say

    setUsable(pool, 1);
    await run(T0 + MIN, receiver);
    await run(T0 + 2 * MIN, receiver);
    expect(receiver.sent.map((entry) => entry.event)).toEqual(['pool.low']);
    expect(receiver.sent[0]?.body).toMatchObject({
      provider: { id: pool.provider.id },
      pool: { enabled: 10, usable: 1, level: 'low' },
    });
    expect(providerRow(pool.provider.id)).toMatchObject({ alert_level: 'low', alert_failures: 0 });
    expect(poolEvents('alert_sent')).toBe(1);
  });

  it('escalates low -> depleted only after the 15 minute gap, then reports recovery', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    const receiver = hook();
    setUsable(pool, 1);
    await run(T0, receiver);
    setUsable(pool, 0);
    await run(T0 + 5 * MIN, receiver); // suppressed: only 5 minutes after the last one
    expect(receiver.sent.map((entry) => entry.event)).toEqual(['pool.low']);
    await run(T0 + 16 * MIN, receiver);
    setUsable(pool, 10);
    await run(T0 + 40 * MIN, receiver);
    expect(receiver.sent.map((entry) => entry.event)).toEqual([
      'pool.low',
      'pool.depleted',
      'pool.recovered',
    ]);
  });

  it('does not repeat a flap: low -> ok -> low inside the window sends nothing more', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    const receiver = hook();
    setUsable(pool, 1);
    await run(T0, receiver);
    setUsable(pool, 10);
    await run(T0 + 2 * MIN, receiver);
    setUsable(pool, 1);
    await run(T0 + 4 * MIN, receiver);
    await run(T0 + 20 * MIN, receiver); // window over, level equals the notified one
    expect(receiver.sent.map((entry) => entry.event)).toEqual(['pool.low']);
  });

  it('sends one message for the current level when it differs after the window', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    const receiver = hook();
    setUsable(pool, 1);
    await run(T0, receiver);
    setUsable(pool, 10);
    await run(T0 + 2 * MIN, receiver);
    await run(T0 + 20 * MIN, receiver);
    expect(receiver.sent.map((entry) => entry.event)).toEqual(['pool.low', 'pool.recovered']);
  });

  it('records the level without sending when the event is not subscribed', async () => {
    configure(['pool.depleted']);
    const pool = makePool({ keyCount: 10 });
    const receiver = hook();
    setUsable(pool, 1);
    await run(T0, receiver);
    expect(receiver.sent).toHaveLength(0);
    expect(providerRow(pool.provider.id).alert_level).toBe('low');
  });

  it('treats an empty pool like an ok one and ignores disabled providers', async () => {
    configure();
    makePool({ keyCount: 1, name: 'solo' });
    const off = makePool({ keyCount: 10, name: 'off' });
    setUsable(off, 0);
    execute('UPDATE providers SET enabled = 0 WHERE id = ?', [off.provider.id]);
    const receiver = hook();
    await run(T0, receiver);
    expect(receiver.sent).toHaveLength(0);
  });

  it('keeps a pasted key in a provider name out of the payload', async () => {
    configure();
    const pool = makePool({ keyCount: 10, name: 'Prod sk-ant-api03-ABCDEFGHIJKLMNOP1234' });
    setUsable(pool, 1);
    const receiver = hook();
    await run(T0, receiver);
    expect(receiver.sent[0]?.request.body).not.toContain('sk-ant-api03-ABCDEFGHIJKLMNOP1234');
  });
});

describe('evaluateAlerts: delivery failures', () => {
  it('retries after 1, 5 and then stops with one alert_failed event', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    setUsable(pool, 1);
    const receiver = hook(500);
    await run(T0, receiver);
    await run(T0 + 30_000, receiver); // too early
    expect(receiver.sent).toHaveLength(1);
    await run(T0 + MIN + 1000, receiver);
    expect(receiver.sent).toHaveLength(2);
    await run(T0 + 2 * MIN, receiver); // 5 minute wait not over
    expect(receiver.sent).toHaveLength(2);
    await run(T0 + 7 * MIN, receiver);
    expect(receiver.sent).toHaveLength(3);
    expect(providerRow(pool.provider.id)).toMatchObject({ alert_level: 'ok', alert_failures: 3 });
    expect(poolEvents('alert_failed')).toBe(1);

    await run(T0 + 60 * MIN, receiver); // given up for this level
    expect(receiver.sent).toHaveLength(3);
  });

  it('starts over when the level changes after giving up', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    setUsable(pool, 1);
    const receiver = hook(500);
    await run(T0, receiver);
    await run(T0 + 2 * MIN, receiver);
    await run(T0 + 8 * MIN, receiver);
    expect(providerRow(pool.provider.id).alert_failures).toBe(3);
    setUsable(pool, 0);
    receiver.status = 200;
    await run(T0 + 30 * MIN, receiver);
    expect(receiver.sent.at(-1)?.event).toBe('pool.depleted');
    expect(providerRow(pool.provider.id)).toMatchObject({ alert_level: 'depleted', alert_failures: 0 });
  });

  it('never stores the destination or secret in the last-delivery record', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    setUsable(pool, 1);
    await run(T0, hook(503));
    const last = readSetting('alerts.webhook.last_delivery') ?? '';
    expect(last).toContain('http_503');
    expect(last).not.toContain('hooks.example.com');
    expect(last).not.toContain('whsec');
  });
});

describe('evaluateAlerts: budget and isolation', () => {
  it('starts at most three deliveries per beat and catches up on the next', async () => {
    configure();
    const pools = Array.from({ length: 5 }, (_, index) => makePool({ keyCount: 10, name: `p${index}` }));
    pools.forEach((pool) => setUsable(pool, 1));
    const receiver = hook();
    await run(T0, receiver);
    expect(receiver.sent).toHaveLength(ALERTS_PER_BEAT);
    await run(T0 + MIN, receiver);
    expect(receiver.sent).toHaveLength(5);
    const notified = new Set(receiver.sent.map((entry) => (entry.body.provider as { id: string }).id));
    expect(notified.size).toBe(5);
  });

  it('a receiver that never answers does not stop the patrol heartbeat', async () => {
    configure();
    const pool = makePool({ keyCount: 10 });
    setUsable(pool, 1);
    const hung = hook(() => new Promise<never>(() => undefined));
    const tick = vi.fn(async () => undefined);
    startPatrolScheduler({
      heartbeatMs: 15,
      tick,
      alerts: () => evaluateAlerts({ transport: hung.transport, allowPrivate: false }),
    });
    await vi.waitFor(() => expect(tick.mock.calls.length).toBeGreaterThanOrEqual(3), { timeout: 2000 });
    stopPatrolScheduler();
    expect(hung.sent).toHaveLength(1); // the in-flight guard kept it to one delivery
  });
});

describe('evaluateAlerts: auto-disabled keys', () => {
  const autoDisable = (pool: PoolFixture, label: string) =>
    appendCredentialEvent({
      providerId: pool.provider.id,
      credentialId: pool.ids[0] as string,
      label,
      kind: 'auto_disabled',
      actor: 'system:patrol',
      detail: 'three invalid results',
    });

  it('does not replay history when the cursor is first created', async () => {
    const pool = makePool({ keyCount: 3 });
    autoDisable(pool, 'old key');
    configure();
    const receiver = hook();
    await run(T0, receiver);
    expect(receiver.sent).toHaveLength(0);
    expect(readSetting(AUTO_DISABLED_CURSOR_KEY)).not.toBeNull();
  });

  it('reports new events once, merged per provider, and advances the cursor on success', async () => {
    const pool = makePool({ keyCount: 3 });
    configure();
    const receiver = hook();
    await run(T0, receiver); // creates the cursor
    for (let n = 1; n <= 12; n += 1) autoDisable(pool, `Key ${n}`);
    await run(T0 + MIN, receiver);
    await run(T0 + 2 * MIN, receiver);
    const sent = receiver.sent.filter((entry) => entry.event === 'credential.auto_disabled');
    expect(sent).toHaveLength(1);
    const payloadPool = sent[0]?.body.pool as { disabled: number; labels: string[] };
    expect(payloadPool.disabled).toBe(12);
    expect(payloadPool.labels).toHaveLength(11);
    expect(payloadPool.labels.at(-1)).toBe('+2 more');
  });

  it('keeps the batch for the next beat when delivery fails', async () => {
    const pool = makePool({ keyCount: 3 });
    configure();
    const receiver = hook(500);
    await run(T0, receiver);
    autoDisable(pool, 'Key A');
    const before = readSetting(AUTO_DISABLED_CURSOR_KEY);
    await run(T0 + MIN, receiver);
    expect(readSetting(AUTO_DISABLED_CURSOR_KEY)).toBe(before);
    receiver.status = 200;
    await run(T0 + 2 * MIN, receiver);
    expect(readSetting(AUTO_DISABLED_CURSOR_KEY)).not.toBe(before);
    expect(receiver.sent.filter((entry) => entry.event === 'credential.auto_disabled')).toHaveLength(2);
  });

  it('scrubs a key-shaped label', async () => {
    const pool = makePool({ keyCount: 3 });
    configure();
    const receiver = hook();
    await run(T0, receiver);
    autoDisable(pool, 'sk-ant-api03-ABCDEFGHIJKLMNOP1234');
    await run(T0 + MIN, receiver);
    expect(receiver.sent[0]?.request.body).not.toContain('ABCDEFGHIJKLMNOP1234');
  });

  it('leaves the credential_events table otherwise untouched', () => {
    expect(queryAll('SELECT 1 FROM credential_events')).toHaveLength(0);
  });
});
