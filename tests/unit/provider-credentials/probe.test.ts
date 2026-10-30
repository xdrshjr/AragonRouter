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

beforeEach(() => {
  prepareTestEnv();
});

describe('probeUpstream', () => {
  const target = { baseUrl: 'https://p.test', protocol: 'anthropic' as const, apiKey: 'sk-probe-secret-key-1' };

  it('reports a reachable provider with its model count', async () => {
    const fetchImpl = answering(200, JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }));
    const probe = await probeUpstream(target, fetchImpl);
    expect(probe).toMatchObject({ ok: true, kind: 'ok', status: 200 });
    expect(probe.message).toBe('upstream reachable: GET /v1/models returned 2 models');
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
    const result = await probeCredential(pool.provider.id, id, { fetchImpl: answering(401) });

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
    await probeCredential(pool.provider.id, id, { fetchImpl: answering(500) });
    const healed = await probeCredential(pool.provider.id, id, { fetchImpl: answering(200, '{"data":[]}') });
    expect(healed).toMatchObject({ ok: true, health: 'ok' });
    expect(getCredential(pool.provider.id, id)).toMatchObject({ cooldownUntil: null, consecutiveFailures: 0 });
  });

  it('an inconclusive test leaves health and cooldown as they were', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    await probeCredential(pool.provider.id, id, { fetchImpl: answering(500) });
    const before = getCredential(pool.provider.id, id);
    const result = await probeCredential(pool.provider.id, id, { fetchImpl: answering(404) });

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
    });

    await expect(
      probeCredential(pool.provider.id, id, { fetchImpl: answering(200) }),
    ).rejects.toBeInstanceOf(CredentialConflictError);
    release(new Response('{"data":[]}', { status: 200 }));
    await first;
    await expect(
      probeCredential(pool.provider.id, id, { fetchImpl: answering(200) }),
    ).resolves.toMatchObject({ ok: true });
  });

  it('reports an undecryptable key as an error result instead of throwing', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    execute("UPDATE provider_credentials SET key_enc = 'AAAA' WHERE id = ?", [id]);
    const result = await probeCredential(pool.provider.id, id, { fetchImpl: answering(200) });
    expect(result).toMatchObject({ ok: false, health: 'error' });
    expect(result.message).toContain('cannot be decrypted');
  });

  it('does not reveal a credential of another provider', async () => {
    const one = makePool({ keyCount: 1, name: 'one' });
    const other = makePool({ keyCount: 1, name: 'other', baseUrl: 'https://o.test', keys: ['sk-other-key-value-1'] });
    await expect(
      probeCredential(one.provider.id, other.ids[0] as string, { fetchImpl: answering(200) }),
    ).rejects.toBeInstanceOf(CredentialNotFoundError);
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
    });
    expect(sequential.peak()).toBe(1);
    expect(first.summary).toEqual({ ok: 6, failed: 0, inconclusive: 0 });

    const parallel = gauge();
    await runProbeBatch(pool.provider.id, pool.ids, {
      mode: 'parallel',
      concurrency: 3,
      fetchImpl: parallel.fetchImpl,
    });
    expect(parallel.peak()).toBe(3);
  });

  it('reports a bad id as a failed result and keeps going', async () => {
    const pool = makePool({ keyCount: 1 });
    const batch = await runProbeBatch(pool.provider.id, ['nope', pool.ids[0] as string], {
      fetchImpl: answering(200, '{"data":[]}'),
    });
    expect(batch.results[0]?.result.ok).toBe(false);
    expect(batch.results[1]?.result.ok).toBe(true);
    expect(batch.summary).toEqual({ ok: 1, failed: 1, inconclusive: 0 });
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
