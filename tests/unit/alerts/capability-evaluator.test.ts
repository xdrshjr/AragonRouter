/**
 * AC-42 (W3-3): proactive alerts for the media capability pools.
 *
 * The media evaluator is a hand-kept copy of the LLM one (it must not touch the LLM path),
 * so the guard against the two drifting apart is the first block below: ONE scenario table
 * drives both evaluators through the public `evaluateAlerts` entry point and every row must
 * produce the same sends, the same stored level and the same audit events. The rest pins
 * what only the media side does: its own `usable` rule (RX-3), the silent states, the
 * shared per-beat budget, the payload and the console feed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as statsRoute from '@/app/api/admin/stats/route';
import { listCapabilityPoolAlerts } from '@/lib/alerts/capability-evaluator';
import {
  ALERTS_PER_BEAT,
  evaluateAlerts,
  resetAlertStateForTests,
} from '@/lib/alerts/evaluator';
import { saveWebhook } from '@/lib/alerts/webhook-config';
import type { TransportRequest } from '@/lib/alerts/webhook-delivery';
import { execute, getDb, queryAll, queryOne } from '@/lib/db';
import { readSetting } from '@/lib/settings';
import { apiRequest, paramsOf } from '../media/api/admin-fixtures';
import { makePool as makeLlmPool } from '../provider-credentials/fixtures';
import {
  addCredentials,
  createImageProvider,
  createSpeechProvider,
  keyFor,
  patchCredential,
  resetMediaPool,
} from '../media/pool-fixtures';
import { adminHeaders, prepareTestEnv } from '../test-helpers';

const T0 = 1_800_000_000_000;
const SUBSCRIBED = ['pool.low', 'pool.depleted', 'pool.recovered'];

/** Scenario times are written in seconds after `T0`. */
const minutes = (count: number): number => count * 60;

interface Receiver {
  status: number;
  sent: Array<{ event: string; body: Record<string, unknown>; request: TransportRequest }>;
  transport: (request: TransportRequest) => Promise<{ status: number }>;
}

function receiver(status = 200): Receiver {
  const state: Receiver = {
    status,
    sent: [],
    transport: async (request) => {
      const body = JSON.parse(request.body) as Record<string, unknown>;
      state.sent.push({ event: String(body.event), body, request });
      return { status: state.status };
    },
  };
  return state;
}

const run = (seconds: number, target: Receiver) =>
  evaluateAlerts({ now: T0 + seconds * 1000, transport: target.transport, allowPrivate: false });

function configure(events: string[] = SUBSCRIBED): void {
  saveWebhook({ url: 'https://hooks.example.com/a', secret: 'whsec-12345678', events });
}

interface AlertRow {
  alert_level: string;
  alert_notified_at: number | null;
  alert_failures: number;
}

function upstreamRow(id: string): AlertRow {
  return queryOne<AlertRow>(
    'SELECT alert_level, alert_notified_at, alert_failures FROM capability_providers WHERE id = ?',
    [id],
  ) as AlertRow;
}

const mediaEvents = (kind: string): number =>
  Number(
    queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM capability_events WHERE kind = ?', [kind])
      ?.n,
  );

/* ------------------------------------------------------------------ the shared table */

interface PoolHandle {
  id: string;
  credentialIds: string[];
}

/** One way to build a pool and read its alert row; implemented once per evaluator. */
interface Subject {
  label: string;
  begin: () => void;
  makePool: (name?: string) => PoolHandle;
  setUsable: (pool: PoolHandle, usable: number | 'none-enabled') => void;
  readRow: (id: string) => AlertRow;
  countEvents: (kind: 'alert_sent' | 'alert_failed') => number;
}

const LLM_SUBJECT: Subject = {
  label: 'LLM evaluator',
  begin: () => {
    prepareTestEnv();
    resetAlertStateForTests();
  },
  makePool: (name) => {
    const pool = makeLlmPool({ keyCount: 10, name: name ?? 'pool-provider' });
    return { id: pool.provider.id, credentialIds: pool.ids };
  },
  setUsable: (pool, usable) => {
    if (usable === 'none-enabled') {
      execute('UPDATE provider_credentials SET enabled = 0 WHERE provider_id = ?', [pool.id]);
      return;
    }
    pool.credentialIds.forEach((id, index) => {
      const health = index < usable ? 'ok' : 'invalid';
      execute('UPDATE provider_credentials SET health = ? WHERE id = ?', [health, id]);
    });
  },
  readRow: (id) =>
    queryOne<AlertRow>(
      'SELECT alert_level, alert_notified_at, alert_failures FROM providers WHERE id = ?',
      [id],
    ) as AlertRow,
  countEvents: (kind) =>
    Number(
      queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM credential_events WHERE credential_id = '' AND kind = ?",
        [kind],
      )?.n,
    ),
};

const MEDIA_SUBJECT: Subject = {
  label: 'media evaluator',
  begin: () => {
    resetMediaPool();
    resetAlertStateForTests();
  },
  makePool: (name) => {
    const provider = createImageProvider({ name: name ?? 'Primary' });
    return { id: provider.id, credentialIds: addCredentials(provider.id, 10) };
  },
  setUsable: (pool, usable) => {
    if (usable === 'none-enabled') {
      execute('UPDATE capability_credentials SET enabled = 0 WHERE provider_id = ?', [pool.id]);
      return;
    }
    pool.credentialIds.forEach((id, index) => {
      patchCredential(id, { health: index < usable ? 'ok' : 'invalid' });
    });
  },
  readRow: upstreamRow,
  countEvents: mediaEvents,
};

interface Step {
  /** Seconds after `T0`. */
  at: number;
  /** Of the pool's 10 keys: 10 = ok, 1 = low, 0 = depleted. */
  usable: number | 'none-enabled';
  /** What the receiver answers during this step. */
  status?: number;
  /** Forget the in-memory retry clock first, as a process restart does. */
  isRestart?: boolean;
}

interface Outcome {
  sent: Array<[event: string, at: number]>;
  level: string;
  failures: number;
  delivered: number;
  gaveUp: number;
}

interface Scenario {
  name: string;
  events?: string[];
  steps: Step[];
  expected: Outcome;
}

const LOW = 'pool.low';
const DEPLETED = 'pool.depleted';
const RECOVERED = 'pool.recovered';

const SCENARIOS: Scenario[] = [
  {
    name: 'tells once that the pool went low and stays quiet while it stays low',
    steps: [{ at: 0, usable: 10 }, { at: minutes(1), usable: 1 }, { at: minutes(2), usable: 1 }],
    expected: {
      sent: [[LOW, minutes(1)]], level: 'low', failures: 0, delivered: 1, gaveUp: 0,
    },
  },
  {
    name: 'escalates low to depleted only after the 15 minute gap, then reports recovery',
    steps: [
      { at: 0, usable: 1 },
      { at: minutes(5), usable: 0 },
      { at: minutes(16), usable: 0 },
      { at: minutes(40), usable: 10 },
    ],
    expected: {
      sent: [[LOW, 0], [DEPLETED, minutes(16)], [RECOVERED, minutes(40)]],
      level: 'ok', failures: 0, delivered: 3, gaveUp: 0,
    },
  },
  {
    name: 'sends nothing more for a flap inside the window',
    steps: [
      { at: 0, usable: 1 },
      { at: minutes(2), usable: 10 },
      { at: minutes(4), usable: 1 },
      { at: minutes(20), usable: 1 },
    ],
    expected: { sent: [[LOW, 0]], level: 'low', failures: 0, delivered: 1, gaveUp: 0 },
  },
  {
    name: 'sends one message for the level it is at once the window has passed',
    steps: [
      { at: 0, usable: 1 },
      { at: minutes(2), usable: 10 },
      { at: minutes(20), usable: 10 },
    ],
    expected: {
      sent: [[LOW, 0], [RECOVERED, minutes(20)]],
      level: 'ok', failures: 0, delivered: 2, gaveUp: 0,
    },
  },
  {
    name: 'holds the recovery back inside the 15 minute window as well',
    steps: [
      { at: 0, usable: 0 },
      { at: minutes(5), usable: 10 },
      { at: minutes(16), usable: 10 },
    ],
    expected: {
      sent: [[DEPLETED, 0], [RECOVERED, minutes(16)]],
      level: 'ok', failures: 0, delivered: 2, gaveUp: 0,
    },
  },
  {
    name: 'only records the level when the event is not subscribed',
    events: [DEPLETED],
    steps: [{ at: 0, usable: 1 }],
    expected: { sent: [], level: 'low', failures: 0, delivered: 0, gaveUp: 0 },
  },
  {
    name: 'still reports a recovery after a level that was recorded silently (RX-4)',
    events: [RECOVERED],
    steps: [{ at: 0, usable: 1 }, { at: minutes(1), usable: 10 }],
    expected: {
      sent: [[RECOVERED, minutes(1)]], level: 'ok', failures: 0, delivered: 1, gaveUp: 0,
    },
  },
  {
    name: 'reports a pool that turns empty as recovered (empty is a configuration state)',
    steps: [{ at: 0, usable: 0 }, { at: minutes(16), usable: 'none-enabled' }],
    expected: {
      sent: [[DEPLETED, 0], [RECOVERED, minutes(16)]],
      level: 'ok', failures: 0, delivered: 2, gaveUp: 0,
    },
  },
  {
    name: 'retries after 1 and 5 minutes, then gives up with one alert_failed event',
    steps: [
      { at: 0, usable: 1, status: 500 },
      { at: 30, usable: 1, status: 500 },
      { at: 61, usable: 1, status: 500 },
      { at: 120, usable: 1, status: 500 },
      { at: minutes(7), usable: 1, status: 500 },
      { at: minutes(60), usable: 1, status: 500 },
    ],
    expected: {
      sent: [[LOW, 0], [LOW, 61], [LOW, minutes(7)]],
      level: 'ok', failures: 3, delivered: 0, gaveUp: 1,
    },
  },
  {
    name: 'starts over when the level changes after giving up',
    steps: [
      { at: 0, usable: 1, status: 500 },
      { at: minutes(2), usable: 1, status: 500 },
      { at: minutes(8), usable: 1, status: 500 },
      { at: minutes(30), usable: 0, status: 200 },
    ],
    expected: {
      sent: [[LOW, 0], [LOW, minutes(2)], [LOW, minutes(8)], [DEPLETED, minutes(30)]],
      level: 'depleted', failures: 0, delivered: 1, gaveUp: 1,
    },
  },
  {
    name: 'forgives a given-up streak after a restart (the retry clock lives in memory)',
    steps: [
      { at: 0, usable: 1, status: 500 },
      { at: minutes(2), usable: 1, status: 500 },
      { at: minutes(8), usable: 1, status: 500 },
      { at: minutes(9), usable: 1, status: 200, isRestart: true },
    ],
    expected: {
      sent: [[LOW, 0], [LOW, minutes(2)], [LOW, minutes(8)], [LOW, minutes(9)]],
      level: 'low', failures: 0, delivered: 1, gaveUp: 1,
    },
  },
];

async function play(subject: Subject, scenario: Scenario): Promise<Outcome> {
  subject.begin();
  configure(scenario.events ?? SUBSCRIBED);
  const pool = subject.makePool();
  const target = receiver();
  const sent: Outcome['sent'] = [];
  for (const step of scenario.steps) {
    if (step.isRestart) resetAlertStateForTests();
    subject.setUsable(pool, step.usable);
    target.status = step.status ?? 200;
    const before = target.sent.length;
    await run(step.at, target);
    for (const entry of target.sent.slice(before)) sent.push([entry.event, step.at]);
  }
  const row = subject.readRow(pool.id);
  return {
    sent,
    level: row.alert_level,
    failures: row.alert_failures,
    delivered: subject.countEvents('alert_sent'),
    gaveUp: subject.countEvents('alert_failed'),
  };
}

describe.each([LLM_SUBJECT, MEDIA_SUBJECT])('one state machine table: $label', (subject) => {
  it.each(SCENARIOS)('$name', async (scenario) => {
    expect(await play(subject, scenario)).toEqual(scenario.expected);
  });
});

describe('the two evaluators never drift apart (RX-4)', () => {
  it.each(SCENARIOS)('$name', async (scenario) => {
    const llm = await play(LLM_SUBJECT, scenario);
    const media = await play(MEDIA_SUBJECT, scenario);
    expect(media).toEqual(llm);
  });
});

/* ------------------------------------------------------------------ media only */

function mediaPool(name = 'Seedream main', keyCount = 3) {
  const provider = createImageProvider({ name });
  return { provider, ids: addCredentials(provider.id, keyCount) };
}

/** Mark every key of a pool as persistently bad (`invalid`), outside any cooldown. */
function breakAll(ids: string[]): void {
  for (const id of ids) patchCredential(id, { health: 'invalid' });
}

beforeEach(() => {
  MEDIA_SUBJECT.begin();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('what counts as usable in a media pool (RX-3)', () => {
  it('keeps a single key in a rate_limited cooldown ok: a 429 heals itself', async () => {
    configure();
    const { provider, ids } = mediaPool('Unsplash demo', 1);
    patchCredential(ids[0] as string, {
      health: 'rate_limited',
      cooldown_until: T0 + minutes(30) * 1000,
      last_status: 429,
    });
    const target = receiver();
    await run(0, target);
    await run(minutes(40), target); // the cooldown is over
    expect(target.sent).toHaveLength(0);
    expect(upstreamRow(provider.id).alert_level).toBe('ok');
    expect(listCapabilityPoolAlerts(T0)).toEqual([]);
  });

  it('calls a single invalid key in its cooldown depleted and tells the receiver', async () => {
    configure();
    const { ids } = mediaPool('Seedream main', 1);
    patchCredential(ids[0] as string, {
      health: 'invalid',
      cooldown_until: T0 + minutes(30) * 1000,
    });
    const target = receiver();
    await run(0, target);
    expect(target.sent.map((entry) => entry.event)).toEqual([DEPLETED]);
    expect(target.sent[0]?.body.pool).toEqual({ enabled: 1, usable: 0, level: 'depleted' });
  });

  it('calls a single exhausted key past its cooldown depleted too (awaiting recheck)', async () => {
    configure();
    const { ids } = mediaPool('Seedream main', 1);
    patchCredential(ids[0] as string, { health: 'exhausted', cooldown_until: T0 - 1000 });
    const target = receiver();
    await run(0, target);
    expect(target.sent.map((entry) => entry.event)).toEqual([DEPLETED]);
  });

  it('reports a recovery once the single bad key is back', async () => {
    configure();
    const { ids } = mediaPool('Seedream main', 1);
    patchCredential(ids[0] as string, { health: 'invalid', cooldown_until: null });
    const target = receiver();
    await run(0, target);
    patchCredential(ids[0] as string, { health: 'ok' });
    await run(minutes(20), target);
    expect(target.sent.map((entry) => entry.event)).toEqual([DEPLETED, RECOVERED]);
  });

  it('is low with one of two keys invalid but ok with one of two rate limited', async () => {
    configure();
    const flaky = mediaPool('Flaky', 2);
    const limited = mediaPool('Limited', 2);
    patchCredential(flaky.ids[0] as string, { health: 'invalid', cooldown_until: null });
    patchCredential(limited.ids[0] as string, {
      health: 'rate_limited',
      cooldown_until: T0 + minutes(5) * 1000,
    });
    const target = receiver();
    await run(0, target);
    const named = target.sent.map((entry) => [
      (entry.body.provider as { name: string }).name,
      entry.event,
    ]);
    expect(named).toEqual([['Flaky', LOW]]);
  });
});

describe('what stays silent', () => {
  function brokenPool() {
    const pool = mediaPool();
    breakAll(pool.ids);
    return pool;
  }

  it('would alert for the very pool the cases below silence (control)', async () => {
    configure();
    brokenPool();
    const target = receiver();
    await run(0, target);
    expect(target.sent.map((entry) => entry.event)).toEqual([DEPLETED]);
  });

  const SILENCERS: Array<[string, (providerId: string) => void]> = [
    ['the capability is switched off', () =>
      execute("UPDATE capabilities SET enabled = 0 WHERE id = 'ai_image'")],
    ['the upstream is switched off', (id) =>
      execute('UPDATE capability_providers SET enabled = 0 WHERE id = ?', [id])],
    ['every key is switched off (an empty pool)', (id) =>
      execute('UPDATE capability_credentials SET enabled = 0 WHERE provider_id = ?', [id])],
    ['the upstream has no key at all', (id) =>
      execute('DELETE FROM capability_credentials WHERE provider_id = ?', [id])],
  ];

  it.each(SILENCERS)('stays quiet when %s', async (_label, silence) => {
    configure();
    const { provider } = brokenPool();
    silence(provider.id);
    const target = receiver();
    await run(0, target);
    expect(target.sent).toHaveLength(0);
    expect(upstreamRow(provider.id).alert_level).toBe('ok');
    expect(listCapabilityPoolAlerts(T0)).toEqual([]);
  });

  it('does not even look at the upstreams while no webhook is configured', async () => {
    brokenPool();
    const prepare = vi.spyOn(getDb(), 'prepare');
    await run(0, receiver());
    const touched = prepare.mock.calls.filter(([sql]) => /capability_providers/i.test(String(sql)));
    prepare.mockRestore();
    expect(touched).toHaveLength(0);
  });

  it('is switched off completely by POOL_ALERTS=off', async () => {
    vi.stubEnv('POOL_ALERTS', 'off');
    configure();
    const { provider } = brokenPool();
    const target = receiver();
    await run(0, target);
    expect(target.sent).toHaveLength(0);
    expect(upstreamRow(provider.id).alert_level).toBe('ok');
  });
});

describe('the per-beat budget is shared with the LLM pools', () => {
  const lowLlmPools = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => {
      const pool = LLM_SUBJECT.makePool(`llm-${index}`);
      LLM_SUBJECT.setUsable(pool, 1);
      return pool.id;
    });

  const lowMediaPools = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => {
      const pool = MEDIA_SUBJECT.makePool(`media-${index}`);
      MEDIA_SUBJECT.setUsable(pool, 1);
      return pool.id;
    });

  const providerIds = (target: Receiver): string[] =>
    target.sent.map((entry) => (entry.body.provider as { id: string }).id);

  it('lets media pools take their turn next beat after the LLM pools used this one', async () => {
    configure();
    const llm = lowLlmPools(ALERTS_PER_BEAT);
    const media = lowMediaPools(2);
    const target = receiver();
    await run(0, target);
    expect(new Set(providerIds(target))).toEqual(new Set(llm));
    await run(minutes(1), target);
    expect(new Set(providerIds(target).slice(ALERTS_PER_BEAT))).toEqual(new Set(media));
  });

  it('spends what the LLM pools left over on the media pools in the same beat', async () => {
    configure();
    const llm = lowLlmPools(1);
    const media = lowMediaPools(3);
    const target = receiver();
    await run(0, target);
    expect(target.sent).toHaveLength(ALERTS_PER_BEAT);
    const ids = providerIds(target);
    expect(ids[0]).toBe(llm[0]);
    expect(ids.slice(1).every((id) => media.includes(id))).toBe(true);
  });

  it('catches up on the media pools one beat could not afford, so none is starved', async () => {
    configure();
    const media = lowMediaPools(5);
    const target = receiver();
    await run(0, target);
    await run(minutes(1), target);
    expect(target.sent).toHaveLength(5);
    expect(new Set(providerIds(target))).toEqual(new Set(media));
  });
});

describe('the payload', () => {
  it('keeps provider and pool, adds the capability and writes the text in English', async () => {
    configure();
    const { provider, ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    const target = receiver();
    await run(0, target);
    const body = target.sent[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      event: DEPLETED,
      provider: { id: provider.id, name: 'Seedream main' },
      capability: 'ai_image',
      pool: { enabled: 3, usable: 0, level: 'depleted' },
      text: '[AragonRouter] Seedream main (ai_image) pool is depleted: 0 of 3 keys usable.',
    });
    expect(String(body.id)).toMatch(/^evt_/);
    expect(new Date(String(body.createdAt)).getTime()).toBe(T0);
  });

  it('words a recovery the way the LLM evaluator does', async () => {
    configure();
    const { ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    const target = receiver();
    await run(0, target);
    for (const id of ids) patchCredential(id, { health: 'ok' });
    await run(minutes(20), target);
    expect(target.sent[1]?.body.text).toBe(
      '[AragonRouter] Seedream main (ai_image) pool recovered: 3 of 3 keys usable.',
    );
  });

  it('names the capability of each upstream', async () => {
    configure();
    breakAll(mediaPool('Seedream main').ids);
    const voice = createSpeechProvider({ name: 'Voice' });
    breakAll(addCredentials(voice.id, 2));
    const target = receiver();
    await run(0, target);
    const pairs = target.sent.map((entry) => [
      (entry.body.provider as { name: string }).name,
      entry.body.capability,
    ]);
    expect(pairs).toEqual(
      expect.arrayContaining([['Seedream main', 'ai_image'], ['Voice', 'tts']]),
    );
    expect(pairs).toHaveLength(2);
  });

  it('leaves the capability field out of an LLM pool payload', async () => {
    configure();
    const pool = LLM_SUBJECT.makePool();
    LLM_SUBJECT.setUsable(pool, 1);
    const target = receiver();
    await run(0, target);
    expect(Object.keys(target.sent[0]?.body ?? {})).not.toContain('capability');
  });

  it('wipes a key pasted into an upstream name before it leaves the box', async () => {
    configure();
    const { provider, ids } = mediaPool('Seedream main', 3);
    execute('UPDATE capability_providers SET name = ? WHERE id = ?', [
      'Prod sk-ant-api03-ABCDEFGHIJKLMNOP1234',
      provider.id,
    ]);
    breakAll(ids);
    const target = receiver();
    await run(0, target);
    expect(target.sent[0]?.request.body).not.toContain('ABCDEFGHIJKLMNOP1234');
    expect(String(target.sent[0]?.body.text)).toContain('Prod');
  });
});

describe('no plaintext key escapes', () => {
  it('keeps the keys out of payloads, events, the delivery record and the logs', async () => {
    const logged: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    configure();
    const { ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    const target = receiver(500);
    for (const seconds of [0, 61, minutes(7)]) await run(seconds, target); // gives up
    target.status = 200;
    patchCredential(ids[0] as string, { health: 'ok' }); // a new level: low
    await run(minutes(30), target);
    for (const id of ids) patchCredential(id, { health: 'ok' });
    await run(minutes(60), target); // recovered

    const everything = JSON.stringify([
      target.sent.map((entry) => entry.request.body),
      queryAll('SELECT * FROM capability_events'),
      readSetting('alerts.webhook.last_delivery'),
      logged,
    ]);
    expect(target.sent.map((entry) => entry.event)).toEqual([
      DEPLETED, DEPLETED, DEPLETED, LOW, RECOVERED,
    ]);
    expect(mediaEvents('alert_failed')).toBe(1);
    expect(mediaEvents('alert_sent')).toBe(2);
    for (let index = 0; index < 3; index += 1) {
      expect(everything).not.toContain(keyFor(`bulk-${index}`));
    }
    expect(everything).not.toContain('whsec-12345678');
  });
});

describe('the audit events and the retry clock', () => {
  it('writes alert_sent under the alerts actor, naming the event and the status', async () => {
    configure();
    const { provider, ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    await run(0, receiver());
    expect(
      queryAll(
        `SELECT capability_id, provider_id, credential_id, kind, actor, detail
           FROM capability_events WHERE kind LIKE 'alert_%'`,
      ),
    ).toEqual([
      {
        capability_id: 'ai_image',
        provider_id: provider.id,
        credential_id: '',
        kind: 'alert_sent',
        actor: 'system:alerts',
        detail: 'pool.depleted HTTP 200',
      },
    ]);
  });

  it('writes alert_failed only on the third failure, with the reason and no URL', async () => {
    configure();
    breakAll(mediaPool('Seedream main', 3).ids);
    const target = receiver(503);
    await run(0, target);
    await run(61, target);
    expect(mediaEvents('alert_failed')).toBe(0);
    await run(minutes(7), target);
    const failed = queryOne<{ detail: string; actor: string }>(
      "SELECT detail, actor FROM capability_events WHERE kind = 'alert_failed'",
    );
    expect(failed).toEqual({ detail: 'pool.depleted gave up: http_503', actor: 'system:alerts' });
  });

  it('keeps its retry clock apart from the LLM one and clears both on reset', async () => {
    configure();
    const media = mediaPool('Seedream main', 3);
    breakAll(media.ids);
    const llm = LLM_SUBJECT.makePool();
    LLM_SUBJECT.setUsable(llm, 1);
    await run(0, receiver(500));

    const clocks = (key: string): Map<string, unknown> =>
      (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for(key)] as Map<
        string,
        unknown
      >;
    const mediaClock = clocks('aragon.capabilityAlertAttempts');
    const llmClock = clocks('aragon.alertAttempts');
    expect([...mediaClock.keys()]).toEqual([media.provider.id]);
    expect([...llmClock.keys()]).toEqual([llm.id]);
    resetAlertStateForTests();
    expect(mediaClock.size + llmClock.size).toBe(0);
  });

  it('gives every upstream a fresh start when the webhook is saved again', () => {
    const { provider } = mediaPool();
    execute('UPDATE capability_providers SET alert_failures = 3 WHERE id = ?', [provider.id]);
    configure();
    expect(upstreamRow(provider.id).alert_failures).toBe(0);
  });
});

describe('the overview feed (GET /api/admin/stats)', () => {
  interface PoolAlertJson {
    providerId: string;
    name: string;
    level: string;
    usable: number;
    enabled: number;
    capabilityId?: string;
  }

  async function readPoolAlerts(): Promise<PoolAlertJson[]> {
    const response = await statsRoute.GET(
      new Request('http://localhost/api/admin/stats', { headers: adminHeaders() }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: { poolAlerts: PoolAlertJson[] } };
    return payload.data.poolAlerts;
  }

  it('lists a media pool with its capability although no webhook is configured', async () => {
    const { provider, ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    expect(readSetting('alerts.webhook.url')).toBeNull();
    expect(await readPoolAlerts()).toEqual([
      {
        providerId: provider.id,
        name: 'Seedream main',
        level: 'depleted',
        usable: 0,
        enabled: 3,
        capabilityId: 'ai_image',
      },
    ]);
  });

  it('puts the LLM pools first and leaves them without a capability id', async () => {
    const llm = LLM_SUBJECT.makePool('Claude');
    LLM_SUBJECT.setUsable(llm, 0);
    breakAll(mediaPool('Seedream main', 3).ids);
    const alerts = await readPoolAlerts();
    expect(alerts.map((alert) => alert.name)).toEqual(['Claude', 'Seedream main']);
    expect(alerts[0]).not.toHaveProperty('capabilityId');
    expect(alerts[1]?.capabilityId).toBe('ai_image');
  });

  it('lists only low and depleted pools of enabled upstreams of enabled capabilities', () => {
    mediaPool('Healthy', 3);
    const thin = mediaPool('Thin', 10);
    patchCredential(thin.ids[0] as string, { health: 'ok' });
    for (const id of thin.ids.slice(1)) patchCredential(id, { health: 'invalid' });
    const off = mediaPool('Off', 3);
    breakAll(off.ids);
    execute('UPDATE capability_providers SET enabled = 0 WHERE id = ?', [off.provider.id]);
    expect(listCapabilityPoolAlerts(T0)).toEqual([
      {
        providerId: thin.provider.id,
        name: 'Thin',
        level: 'low',
        usable: 1,
        enabled: 10,
        capabilityId: 'ai_image',
      },
    ]);
  });
});

describe('the alert state stays internal', () => {
  it('shows none of the three columns in an upstream DTO or in the upstream list', async () => {
    configure();
    const { provider, ids } = mediaPool('Seedream main', 3);
    breakAll(ids);
    await run(0, receiver());
    expect(upstreamRow(provider.id).alert_level).toBe('depleted');

    const single = await providerRoute.GET(
      apiRequest('GET', `/api/admin/capability-providers/${provider.id}`),
      paramsOf({ id: provider.id }),
    );
    const list = await providersRoute.GET(apiRequest('GET', '/api/admin/capability-providers'));
    for (const response of [single, list]) {
      expect(response.status).toBe(200);
      expect(await response.text()).not.toMatch(/alert/i);
    }
  });
});
