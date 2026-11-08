import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CredentialConflictError,
  CredentialNotFoundError,
  getCredential,
  probeCredential,
  probeUpstream,
  runProbeBatch,
} from '@/lib/provider-credentials';
import { execute } from '@/lib/db';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

function answering(status: number, body = '', headers: HeadersInit = {}): typeof fetch {
  return vi.fn(async () => new Response(body || null, { status, headers })) as unknown as typeof fetch;
}

/**
 * Two-leg probe: the connectivity answer and the real-call answer, scripted per key.
 *
 * `chat` is keyed by the upstream credential the gateway presents, so one fake can answer
 * `/v1/models` for everybody and a 402 for the keys that are out of credit.
 */
function twoLegs(options: {
  models?: (key: string) => Response;
  chat?: (key: string) => Response;
}): typeof fetch & ReturnType<typeof vi.fn> {
  const impl = vi.fn(async (_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const key = headers['x-api-key'] ?? (headers.authorization ?? '').replace(/^Bearer /, '');
    const path = String(_url);
    if (path.endsWith('/v1/models')) {
      return options.models ? options.models(key) : new Response('{"data":[{"id":"claude-3-5-haiku-latest"}]}', { status: 200 });
    }
    return options.chat ? options.chat(key) : new Response('{"content":[{"type":"text","text":"p"}]}', { status: 200 });
  });
  return impl as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const MODELS_OK = () => new Response('{"data":[{"id":"claude-3-5-haiku-latest"}]}', { status: 200 });
const CHAT_OK = () => new Response('{"content":[{"type":"text","text":"p"}]}', { status: 200 });
const CHAT_402 = () =>
  new Response(
    JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'Your credit balance is too low' } }),
    { status: 402, statusText: 'Payment Required', headers: { 'content-type': 'application/json' } },
  );

beforeEach(() => {
  prepareTestEnv();
  // The suite drives the legs explicitly; nothing here may reach for a real call by default.
  process.env.CREDENTIAL_PROBE_INFERENCE = 'off';
});

describe('probeUpstream', () => {
  const target = { baseUrl: 'https://p.test', protocol: 'anthropic' as const, apiKey: 'sk-probe-secret-key-1' };

  it('reports a reachable provider with its model count', async () => {
    const fetchImpl = answering(200, JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }));
    const probe = await probeUpstream(target, fetchImpl);
    expect(probe).toMatchObject({ ok: true, kind: 'ok', status: 200 });
    expect(probe.message).toBe('upstream reachable: GET /v1/models returned 2 models');
  });

  it('brings back the model ids the real call may use', async () => {
    const body = JSON.stringify({ data: [{ id: 'claude-3-5-haiku-latest' }, { id: 'x-embed' }, { id: '' }] });
    const probe = await probeUpstream(target, answering(200, body));
    expect(probe.models).toEqual(['claude-3-5-haiku-latest', 'x-embed']);
  });

  it('classifies the answers that say something about the key', async () => {
    expect((await probeUpstream(target, answering(401))).kind).toBe('invalid');
    expect((await probeUpstream(target, answering(403))).kind).toBe('invalid');
    expect((await probeUpstream(target, answering(402))).kind).toBe('exhausted');
    expect((await probeUpstream(target, answering(500))).kind).toBe('error');
    const limited = await probeUpstream(target, answering(429, 'slow down', { 'retry-after': '9' }));
    expect(limited).toMatchObject({ ok: false, kind: 'rate_limited' });
    expect(limited.message).toContain('key accepted but rate limited');
    expect(limited.verdict.retryAfterMs).toBe(9_000);
  });

  it('calls a missing /v1/models inconclusive rather than a bad key', async () => {
    for (const status of [404, 405, 501]) {
      const probe = await probeUpstream(target, answering(status));
      expect(probe).toMatchObject({ ok: false, inconclusive: true });
      expect(probe.message).toContain('not offered by this provider');
    }
  });

  it('reports a timeout and a transport failure without echoing the key', async () => {
    const timeout = Object.assign(new Error('aborted due to timeout'), { name: 'TimeoutError' });
    const slow = await probeUpstream(target, vi.fn(async () => { throw timeout; }) as unknown as typeof fetch);
    expect(slow.message).toBe('upstream did not answer within 5000 ms');

    const broken = await probeUpstream(
      target,
      vi.fn(async () => { throw new TypeError(`connect failed for ${target.apiKey}`); }) as unknown as typeof fetch,
    );
    expect(broken.message).toContain('unreachable');
    expect(broken.message).not.toContain(target.apiKey);
  });
});

describe('probeCredential', () => {
  it('books the result and persists the last-check columns', async () => {
    const pool = makePool({ keyCount: 2 });
    const id = pool.ids[0] as string;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: answering(401),
      inference: false,
    });

    expect(result).toMatchObject({ ok: false, inconclusive: false, health: 'invalid', status: 401 });
    expect(getCredential(pool.provider.id, id)).toMatchObject({
      health: 'invalid',
      availability: 'cooling',
      lastStatus: 401,
      failureCount: 0,
    });
    expect(getCredential(pool.provider.id, id)?.lastCheckedAt).not.toBeNull();
  });

  it('can test a disabled key before it is switched on, and a success clears an old failure', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [id]);
    await probeCredential(pool.provider.id, id, { fetchImpl: answering(500), inference: false });
    const healed = await probeCredential(pool.provider.id, id, {
      fetchImpl: answering(200, '{"data":[]}'),
      inference: false,
    });
    expect(healed).toMatchObject({ ok: true, health: 'ok' });
    expect(getCredential(pool.provider.id, id)).toMatchObject({ cooldownUntil: null, consecutiveFailures: 0 });
  });

  it('an inconclusive test leaves health and cooldown as they were', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    await probeCredential(pool.provider.id, id, { fetchImpl: answering(500), inference: false });
    const before = getCredential(pool.provider.id, id);
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: answering(404),
      inference: false,
    });

    expect(result).toMatchObject({ ok: false, inconclusive: true, health: 'error' });
    expect(getCredential(pool.provider.id, id)).toMatchObject({
      health: before?.health,
      cooldownUntil: before?.cooldownUntil,
      consecutiveFailures: before?.consecutiveFailures,
      lastStatus: 404,
    });
  });

  it('refuses a second test of the same key while one is running', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const first = probeCredential(pool.provider.id, id, {
      fetchImpl: (() => pending) as unknown as typeof fetch,
      inference: false,
    });

    await expect(
      probeCredential(pool.provider.id, id, { fetchImpl: answering(200), inference: false }),
    ).rejects.toBeInstanceOf(CredentialConflictError);
    release(new Response('{"data":[]}', { status: 200 }));
    await first;
    await expect(
      probeCredential(pool.provider.id, id, { fetchImpl: answering(200), inference: false }),
    ).resolves.toMatchObject({ ok: true });
  });

  it('reports an undecryptable key as an error result instead of throwing', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    execute("UPDATE provider_credentials SET key_enc = 'AAAA' WHERE id = ?", [id]);
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: answering(200),
      inference: false,
    });
    expect(result).toMatchObject({ ok: false, health: 'error' });
    expect(result.message).toContain('cannot be decrypted');
    expect(result.legs).toHaveLength(2);
    expect(result.legs[1]?.attempted).toBe(false);
  });

  it('does not reveal a credential of another provider', async () => {
    const one = makePool({ keyCount: 1, name: 'one' });
    const other = makePool({ keyCount: 1, name: 'other', baseUrl: 'https://o.test', keys: ['sk-other-key-value-1'] });
    await expect(
      probeCredential(one.provider.id, other.ids[0] as string, {
        fetchImpl: answering(200),
        inference: false,
      }),
    ).rejects.toBeInstanceOf(CredentialNotFoundError);
  });
});

describe('probeCredential: the real-call leg', () => {
  it('books an out-of-credit key as exhausted and starts the 30-minute cooldown (AC-1)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({ chat: CHAT_402 }),
      inference: true,
    });

    expect(result).toMatchObject({ ok: false, inconclusive: false, health: 'exhausted' });
    expect(result.decidedBy).toBe('inference');
    expect(result.status).toBe(402);
    expect(result.legs.map((leg) => leg.attempted)).toEqual([true, true]);
    const row = getCredential(pool.provider.id, id);
    expect(row?.health).toBe('exhausted');
    expect(row?.lastError).toContain('no credit left');
    const cooldown = row?.cooldownUntil === null || row?.cooldownUntil === undefined
      ? Number.NaN
      : Date.parse(row.cooldownUntil);
    expect(cooldown - Date.now()).toBeGreaterThan(29 * 60_000);
  });

  it('books a key that really answers as healthy, decided by the real call (AC-2)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({}),
      inference: true,
    });
    expect(result).toMatchObject({ ok: true, inconclusive: false, health: 'ok' });
    expect(result.decidedBy).toBe('inference');
    expect(result.legs.every((leg) => leg.attempted)).toBe(true);
  });

  it('sends no real call when the connectivity leg already condemned the key (AC-3)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const fetchImpl = twoLegs({ models: () => new Response('no', { status: 401 }) });
    const result = await probeCredential(pool.provider.id, id, { fetchImpl, inference: true });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ health: 'invalid', decidedBy: 'models' });
    expect(result.legs[1]).toMatchObject({ attempted: false, name: 'inference' });
  });

  it('verifies a provider that has no /v1/models, which used to be always inconclusive (AC-4)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({ models: () => new Response('', { status: 404 }) }),
      inference: true,
    });
    expect(result).toMatchObject({ ok: true, inconclusive: false, health: 'ok' });
    expect(result.decidedBy).toBe('inference');
  });

  it('keeps the deciding reason when the connectivity preview is long (AC-19)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const longPreview = `gateway noise ${'y'.repeat(320)}`;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({
        models: () => new Response(longPreview, { status: 400 }),
        chat: CHAT_402,
      }),
      inference: true,
    });
    expect(result.decidedBy).toBe('inference');
    expect(result.message).toContain('no credit left');
    expect(result.message.length).toBeLessThanOrEqual(300);
    expect(getCredential(pool.provider.id, id)?.lastError).toContain('no credit left');
  });

  it('never punishes a key for a 200 that carries a non-quota error (AC-18)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const wrapped = () =>
      new Response(JSON.stringify({ error: { message: 'model overloaded' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const kept = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({ chat: wrapped }),
      inference: true,
    });
    // The connectivity leg passed and the real call proved nothing: the key keeps its health.
    expect(kept).toMatchObject({ ok: true, inconclusive: false, health: 'ok', decidedBy: 'models' });
    expect(getCredential(pool.provider.id, id)?.cooldownUntil ?? null).toBeNull();

    // And when neither leg decides, nothing is booked at all - no cooldown, no failure.
    execute("UPDATE provider_credentials SET health = 'unknown' WHERE id = ?", [id]);
    const undecided = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({ models: () => new Response('', { status: 404 }), chat: wrapped }),
      inference: true,
    });
    expect(undecided).toMatchObject({ ok: false, inconclusive: true, health: 'unknown' });
    expect(getCredential(pool.provider.id, id)?.cooldownUntil ?? null).toBeNull();
    expect(getCredential(pool.provider.id, id)?.consecutiveFailures).toBe(0);
  });

  it('does not spend a call on a disabled key unless the caller asks for it (AC-21)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [id]);
    const byDefault = twoLegs({ chat: CHAT_402 });
    const skipped = await probeCredential(pool.provider.id, id, { fetchImpl: byDefault });
    expect(byDefault).toHaveBeenCalledTimes(1);
    expect(skipped.legs[1]).toMatchObject({ attempted: false });
    expect(skipped.health).toBe('ok');

    const explicit = twoLegs({ chat: CHAT_402 });
    const forced = await probeCredential(pool.provider.id, id, {
      fetchImpl: explicit,
      inference: true,
    });
    expect(explicit).toHaveBeenCalledTimes(2);
    expect(forced).toMatchObject({ health: 'exhausted' });
  });

  it('makes one upstream call per key when the probe is switched off (AC-7)', async () => {
    const pool = makePool({ keyCount: 2 });
    const fetchImpl = twoLegs({ chat: CHAT_402 });
    const result = await probeCredential(pool.provider.id, pool.ids[0] as string, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.legs[1]).toMatchObject({ attempted: false });
    expect(result).toMatchObject({ ok: true, decidedBy: 'models' });
  });

  it('never lets the key reach the result, the legs or the books (AC-10)', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const key = pool.keys[0] as string;
    const result = await probeCredential(pool.provider.id, id, {
      fetchImpl: twoLegs({
        chat: () =>
          new Response(JSON.stringify({ error: { message: `credential ${key} is not allowed` } }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          }),
      }),
      inference: true,
    });
    expect(result.message).not.toContain(key);
    for (const leg of result.legs) expect(leg.message).not.toContain(key);
    expect(getCredential(pool.provider.id, id)?.lastError ?? '').not.toContain(key);
  });
});

describe('runProbeBatch', () => {
  /** A fetch that tracks how many calls overlap. */
  function gauge(): { fetchImpl: typeof fetch; peak: () => number } {
    let active = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return new Response('{"data":[]}', { status: 200 });
    }) as unknown as typeof fetch;
    return { fetchImpl, peak: () => peak };
  }

  it('runs one at a time in sequential mode and at most N at once in parallel mode', async () => {
    const pool = makePool({ keyCount: 6 });
    const sequential = gauge();
    const first = await runProbeBatch(pool.provider.id, pool.ids, {
      mode: 'sequential',
      fetchImpl: sequential.fetchImpl,
      inference: false,
    });
    expect(sequential.peak()).toBe(1);
    expect(first.summary).toEqual({ ok: 6, failed: 0, inconclusive: 0, exhausted: 0 });

    const parallel = gauge();
    await runProbeBatch(pool.provider.id, pool.ids, {
      mode: 'parallel',
      concurrency: 3,
      fetchImpl: parallel.fetchImpl,
      inference: false,
    });
    expect(parallel.peak()).toBe(3);
  });

  it('reports a bad id as a failed result and keeps going', async () => {
    const pool = makePool({ keyCount: 1 });
    const batch = await runProbeBatch(pool.provider.id, ['nope', pool.ids[0] as string], {
      fetchImpl: answering(200, '{"data":[]}'),
      inference: false,
    });
    expect(batch.results[0]?.result.ok).toBe(false);
    expect(batch.results[1]?.result.ok).toBe(true);
    expect(batch.summary).toEqual({ ok: 1, failed: 1, inconclusive: 0, exhausted: 0 });
  });

  it('counts the keys that ran out of credit (AC-11)', async () => {
    const pool = makePool({ keyCount: 5 });
    const exhaustedKeys = new Set(pool.keys.slice(0, 3));
    const inconclusiveKey = pool.keys[3] as string;
    const batch = await runProbeBatch(pool.provider.id, pool.ids, {
      mode: 'parallel',
      concurrency: 2,
      inference: true,
      fetchImpl: twoLegs({
        models: (key) => (key === inconclusiveKey ? new Response('', { status: 404 }) : MODELS_OK()),
        chat: (key) => {
          if (key === inconclusiveKey) return new Response('', { status: 404 });
          return exhaustedKeys.has(key) ? CHAT_402() : CHAT_OK();
        },
      }),
    });
    expect(batch.summary).toEqual({ ok: 1, failed: 3, inconclusive: 1, exhausted: 3 });
  });

  it('rejects an empty, oversized or badly configured batch', async () => {
    const pool = makePool({ keyCount: 1 });
    await expect(runProbeBatch(pool.provider.id, [])).rejects.toThrow(/1-25/);
    await expect(runProbeBatch(pool.provider.id, Array.from({ length: 26 }, (_, i) => `x${i}`))).rejects.toThrow(
      /1-25/,
    );
    await expect(runProbeBatch(pool.provider.id, ['a'], { mode: 'both' })).rejects.toThrow(/mode/);
    await expect(
      runProbeBatch(pool.provider.id, ['a'], { mode: 'parallel', concurrency: 11 }),
    ).rejects.toThrow(/concurrency/);
  });
});
