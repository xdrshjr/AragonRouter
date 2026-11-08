import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bulkRoute from '@/app/api/admin/providers/[id]/credentials/bulk/route';
import * as eventsRoute from '@/app/api/admin/providers/[id]/credentials/events/route';
import * as exportRoute from '@/app/api/admin/providers/[id]/credentials/export/route';
import * as idsRoute from '@/app/api/admin/providers/[id]/credentials/ids/route';
import * as importRoute from '@/app/api/admin/providers/[id]/credentials/import/route';
import * as listRoute from '@/app/api/admin/providers/[id]/credentials/route';
import * as oneEventsRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/events/route';
import * as oneRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/route';
import * as testOneRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/test/route';
import * as usageRoute from '@/app/api/admin/providers/[id]/credentials/usage/route';
import * as patrolRoute from '@/app/api/admin/providers/[id]/patrol/run/route';
import * as providerRoute from '@/app/api/admin/providers/[id]/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as statsRoute from '@/app/api/admin/stats/route';
import { execute } from '@/lib/db';
import type {
  CredentialEvent,
  CredentialPublic,
  CredentialUsage,
  PoolAlert,
  ProviderPublic,
} from '@/lib/types';
import { adminHeaders, jsonRequest, prepareTestEnv, readBody, readJson } from '../test-helpers';
import { makePool } from './fixtures';

const BASE = 'http://localhost';

function admin(path: string, init: Parameters<typeof jsonRequest>[1] = {}): Request {
  return jsonRequest(`${BASE}${path}`, { ...init, headers: { ...adminHeaders(), ...init.headers } });
}

function anonymous(path: string, init: Parameters<typeof jsonRequest>[1] = {}): Request {
  return jsonRequest(`${BASE}${path}`, init);
}

type Ctx = { params: Promise<{ id: string; credentialId?: string }> };

function ctx(id: string, credentialId?: string): Ctx {
  return { params: Promise.resolve(credentialId ? { id, credentialId } : { id }) };
}

beforeEach(() => {
  prepareTestEnv();
  // These cases are about the pool operations around a probe, not about the probe itself.
  process.env.CREDENTIAL_PROBE_INFERENCE = 'off';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listing: sort, offset and total', () => {
  it('sorts, pages by offset and rejects hostile sort values with 400', async () => {
    const pool = makePool({ keyCount: 4 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    const page = await readJson<{ data: CredentialPublic[]; total: number; nextCursor: null }>(
      await listRoute.GET(
        admin(`${base}?sort=label&order=desc&limit=2&offset=1`, { method: 'GET' }),
        ctx(pool.provider.id),
      ),
    );
    expect(page.data.map((c) => c.label)).toEqual(['Key 3', 'Key 2']);
    expect(page).toMatchObject({ total: 4, nextCursor: null });
    const hostile = await listRoute.GET(
      admin(`${base}?sort=${encodeURIComponent('label; DROP TABLE providers')}`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(hostile.status).toBe(400);
    const sql = await readBody(hostile);
    expect(sql).not.toContain('DROP TABLE');
  });
});

describe('metadata through the API', () => {
  it('creates and patches note, expiry and rpm limit, and refuses bad values without echoing them', async () => {
    const pool = makePool({ keyCount: 1 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    const created = await listRoute.POST(
      admin(base, {
        body: {
          apiKey: 'sk-ops-new-secret-0001-abcdefghij',
          note: 'billing team',
          expiresAt: '2099-12-31',
          rpmLimit: 30,
        },
      }),
      ctx(pool.provider.id),
    );
    expect(created.status).toBe(201);
    const body = await readJson<{ data: CredentialPublic }>(created);
    expect(body.data).toMatchObject({ note: 'billing team', rpmLimit: 30, expiry: 'ok' });

    const past = await oneRoute.PATCH(
      admin(`${base}/${body.data.id}`, { method: 'PATCH', body: { expiresAt: 'sk-ops-secret-in-date' } }),
      ctx(pool.provider.id, body.data.id),
    );
    expect(past.status).toBe(400);
    expect(await readBody(past)).not.toContain('sk-ops-secret-in-date');
    const old = await oneRoute.PATCH(
      admin(`${base}/${body.data.id}`, { method: 'PATCH', body: { expiresAt: '2001-01-01' } }),
      ctx(pool.provider.id, body.data.id),
    );
    expect(old.status).toBe(400);
  });
});

describe('ids, bulk filter and the scope_changed guard', () => {
  it('selects by filter, then answers 409 with the actual count when the pool moved', async () => {
    const pool = makePool({ keyCount: 5 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    execute("UPDATE provider_credentials SET health = 'invalid' WHERE id IN (?, ?)", [pool.ids[0] as string, pool.ids[1] as string]);
    const scope = await readJson<{
      data: { ids: string[]; total: number; truncated: boolean; breakdown?: unknown };
    }>(
      await idsRoute.GET(admin(`${base}/ids?status=problem`, { method: 'GET' }), ctx(pool.provider.id)),
    );
    expect(scope.data).toMatchObject({ total: 2, truncated: false });
    // The plain `problem` filter carries no breakdown: only `failed` pays for that count.
    expect(scope.data.breakdown).toBeUndefined();

    execute("UPDATE provider_credentials SET health = 'invalid' WHERE id = ?", [pool.ids[2] as string]);
    const stale = await bulkRoute.POST(
      admin(`${base}/bulk`, {
        body: { action: 'delete', filter: { status: 'problem' }, expectedTotal: 2 },
      }),
      ctx(pool.provider.id),
    );
    expect(stale.status).toBe(409);
    expect(await readJson(stale)).toEqual({
      error: { message: expect.any(String), code: 'scope_changed', actual: 3 },
    });

    const fresh = await bulkRoute.POST(
      admin(`${base}/bulk`, {
        body: { action: 'disable', filter: { status: 'problem' }, expectedTotal: 3 },
      }),
      ctx(pool.provider.id),
    );
    expect(fresh.status).toBe(200);
    expect((await readJson<{ data: { affected: number } }>(fresh)).data.affected).toBe(3);
    const missingTotal = await bulkRoute.POST(
      admin(`${base}/bulk`, { body: { action: 'disable', filter: { status: 'problem' } } }),
      ctx(pool.provider.id),
    );
    expect(missingTotal.status).toBe(400);
  });

  it('reports the failed breakdown on /ids and the batch id on a delete', async () => {
    const pool = makePool({ keyCount: 4 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    execute("UPDATE provider_credentials SET health = 'invalid' WHERE id = ?", [pool.ids[0] as string]);
    execute("UPDATE provider_credentials SET health = 'exhausted' WHERE id = ?", [pool.ids[1] as string]);
    execute("UPDATE provider_credentials SET health = 'rate_limited' WHERE id = ?", [pool.ids[2] as string]);

    const scope = await readJson<{
      data: { ids: string[]; total: number; breakdown?: Record<string, number> };
    }>(await idsRoute.GET(admin(`${base}/ids?status=failed`, { method: 'GET' }), ctx(pool.provider.id)));
    expect(scope.data).toMatchObject({
      total: 2,
      breakdown: { invalid: 1, exhausted: 1, error: 0 },
    });

    const deleted = await bulkRoute.POST(
      admin(`${base}/bulk`, { body: { action: 'delete', ids: scope.data.ids } }),
      ctx(pool.provider.id),
    );
    expect(deleted.status).toBe(200);
    const result = await readJson<{ data: { affected: number; batchId?: string } }>(deleted);
    expect(result.data).toMatchObject({ affected: 2 });
    expect(result.data.batchId).toEqual(expect.any(String));
    // The rate-limited key survived, which is the point of excluding it from `failed`.
    expect(
      (
        await readJson<{ data: CredentialPublic[] }>(
          await listRoute.GET(admin(base, { method: 'GET' }), ctx(pool.provider.id)),
        )
      ).data.map((row) => row.id),
    ).toEqual([pool.ids[2], pool.ids[3]]);
  });
});

describe('timeline, usage and export', () => {
  it('shows who did what, per key and for the pool, and survives a deleted key', async () => {
    const pool = makePool({ keyCount: 1 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    const id = pool.ids[0] as string;
    await oneRoute.PATCH(
      admin(`${base}/${id}`, { method: 'PATCH', body: { enabled: false } }),
      ctx(pool.provider.id, id),
    );
    await oneRoute.DELETE(admin(`${base}/${id}`, { method: 'DELETE' }), ctx(pool.provider.id, id));
    const one = await readJson<{ data: CredentialEvent[] }>(
      await oneEventsRoute.GET(admin(`${base}/${id}/events`, { method: 'GET' }), ctx(pool.provider.id, id)),
    );
    expect(one.data.map((event) => event.kind)).toEqual(['deleted', 'disabled']);
    expect(one.data[0]?.actor).toMatch(/^admin:/);
    const all = await readJson<{ data: CredentialEvent[]; nextCursor: string | null }>(
      await eventsRoute.GET(admin(`${base}/events?limit=1`, { method: 'GET' }), ctx(pool.provider.id)),
    );
    expect(all.data).toHaveLength(1);
    expect(all.nextCursor).toEqual(expect.any(String));
    const bad = await eventsRoute.GET(
      admin(`${base}/events?kind=probe`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(bad.status).toBe(400);
  });

  it('serves usage with a window and 404s a key of another provider', async () => {
    const pool = makePool({ keyCount: 1 });
    const other = makePool({ keyCount: 1, name: 'other', keys: ['sk-other-secret-0001-abcdefghij'] });
    const base = `/api/admin/providers/${pool.provider.id}/credentials/usage`;
    const usage = await readJson<{ data: CredentialUsage }>(
      await usageRoute.GET(admin(`${base}?window=1h`, { method: 'GET' }), ctx(pool.provider.id)),
    );
    expect(usage.data.window).toBe('1h');
    expect(usage.data.pool.buckets).toHaveLength(13);
    const foreign = await usageRoute.GET(
      admin(`${base}?credentialId=${other.ids[0]}`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(foreign.status).toBe(404);
    const badWindow = await usageRoute.GET(admin(`${base}?window=1y`, { method: 'GET' }), ctx(pool.provider.id));
    expect(badWindow.status).toBe(400);
  });

  it('exports a CSV attachment named after the provider id', async () => {
    const pool = makePool({ keyCount: 2 });
    const response = await exportRoute.GET(
      admin(`/api/admin/providers/${pool.provider.id}/credentials/export`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toMatch(
      new RegExp(`^attachment; filename="credentials-${pool.provider.id}-\\d{8}\\.csv"$`),
    );
    const text = await response.text();
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(3);
    for (const key of pool.keys) expect(text).not.toContain(key);
  });
});

describe('patrol over HTTP', () => {
  it('saves the settings on the provider and runs a round on demand', async () => {
    const pool = makePool({ keyCount: 2 });
    const patched = await readJson<{ data: ProviderPublic }>(
      await providerRoute.PATCH(
        admin(`/api/admin/providers/${pool.provider.id}`, {
          method: 'PATCH',
          body: { patrolEnabled: true, patrolIntervalMin: 15, autoDisableAfter: 3 },
        }),
        ctx(pool.provider.id),
      ),
    );
    expect(patched.data.patrol).toMatchObject({ enabled: true, intervalMin: 15, autoDisableAfter: 3 });
    const invalid = await providerRoute.PATCH(
      admin(`/api/admin/providers/${pool.provider.id}`, { method: 'PATCH', body: { patrolIntervalMin: 2 } }),
      ctx(pool.provider.id),
    );
    expect(invalid.status).toBe(400);

    const echo = pool.keys.join(' ');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`bad key ${echo}`, { status: 401 })));
    const run = await patrolRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/patrol/run`, { body: {} }),
      ctx(pool.provider.id),
    );
    expect(run.status).toBe(200);
    const text = await readBody(run);
    expect(JSON.parse(text).data.summary).toMatchObject({ checked: 2, failed: 2 });
    for (const key of pool.keys) expect(text).not.toContain(key);
  });
});

describe('pool alerts', () => {
  it('lists them on the stats endpoint and puts the pool summary on every provider', async () => {
    const pool = makePool({ keyCount: 3 });
    execute("UPDATE provider_credentials SET health = 'invalid' WHERE id IN (?, ?)", [pool.ids[0] as string, pool.ids[1] as string]);
    const stats = await readJson<{ data: { poolAlerts: PoolAlert[] } }>(
      await statsRoute.GET(admin('/api/admin/stats', { method: 'GET' })),
    );
    expect(stats.data.poolAlerts).toEqual([
      { providerId: pool.provider.id, name: 'pool-provider', level: 'low', usable: 1, enabled: 3 },
    ]);
    const providers = await readJson<{ data: ProviderPublic[] }>(
      await providersRoute.GET(admin('/api/admin/providers', { method: 'GET' })),
    );
    expect(providers.data[0]?.pool).toMatchObject({ usable: 1, enabled: 3, level: 'low' });
  });
});

describe('every new endpoint is admin-only and leaks no key', () => {
  it('answers 401 without a session', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.provider.id;
    const cid = pool.ids[0] as string;
    const calls: Array<Promise<Response>> = [
      idsRoute.GET(anonymous(`/x`, { method: 'GET' }), ctx(id)),
      eventsRoute.GET(anonymous(`/x`, { method: 'GET' }), ctx(id)),
      oneEventsRoute.GET(anonymous(`/x`, { method: 'GET' }), ctx(id, cid)),
      usageRoute.GET(anonymous(`/x`, { method: 'GET' }), ctx(id)),
      exportRoute.GET(anonymous(`/x`, { method: 'GET' }), ctx(id)),
      patrolRoute.POST(anonymous(`/x`, { body: {} }), ctx(id)),
      bulkRoute.POST(anonymous(`/x`, { body: { action: 'enable', ids: [cid] } }), ctx(id)),
      importRoute.POST(anonymous(`/x`, { body: { text: 'sk-aaaaaaaa1', format: 'key-label' } }), ctx(id)),
      testOneRoute.POST(anonymous(`/x`, { body: {} }), ctx(id, cid)),
    ];
    const statuses = (await Promise.all(calls)).map((response) => response.status);
    expect(statuses).toEqual(statuses.map(() => 401));
  });

  it('keeps the plaintext key out of every new response, even after a hostile upstream', async () => {
    const pool = makePool({ keyCount: 2 });
    const base = `/api/admin/providers/${pool.provider.id}/credentials`;
    // A hostile upstream reflects the key it was called with in the body and reason phrase.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
        const received = Object.values(init.headers).join(' ');
        return new Response(`echo ${received}`, { status: 401, statusText: received.slice(0, 40) });
      }),
    );
    await testOneRoute.POST(admin(`${base}/${pool.ids[0]}/test`, { body: {} }), ctx(pool.provider.id, pool.ids[0]));
    await importRoute.POST(
      admin(`${base}/import`, { body: { text: `${pool.keys[0]},Dup\nsk-ops-fresh-0001-abcdefghij`, format: 'key-label' } }),
      ctx(pool.provider.id),
    );
    const responses = await Promise.all([
      eventsRoute.GET(admin(`${base}/events`, { method: 'GET' }), ctx(pool.provider.id)),
      usageRoute.GET(admin(`${base}/usage`, { method: 'GET' }), ctx(pool.provider.id)),
      exportRoute.GET(admin(`${base}/export`, { method: 'GET' }), ctx(pool.provider.id)),
      idsRoute.GET(admin(`${base}/ids`, { method: 'GET' }), ctx(pool.provider.id)),
      listRoute.GET(admin(base, { method: 'GET' }), ctx(pool.provider.id)),
      statsRoute.GET(admin('/api/admin/stats', { method: 'GET' })),
    ]);
    for (const response of responses) {
      const text = await readBody(response);
      for (const key of pool.keys) {
        expect(text).not.toContain(key);
        expect(text).not.toContain(key.slice(4, 24));
      }
    }
  });
});
