import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bulkRoute from '@/app/api/admin/providers/[id]/credentials/bulk/route';
import * as importRoute from '@/app/api/admin/providers/[id]/credentials/import/route';
import * as listRoute from '@/app/api/admin/providers/[id]/credentials/route';
import * as oneRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/route';
import * as testOneRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/test/route';
import * as testBatchRoute from '@/app/api/admin/providers/[id]/credentials/test/route';
import * as providerTestRoute from '@/app/api/admin/providers/[id]/test/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as modelsRoute from '@/app/api/v1/models/route';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { relay } from '@/lib/proxy';
import type { CredentialImportReport, CredentialPublic, CredentialSummary } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import { clientRequest, errorResponse, recordingFetch } from '../relay-routing/fixtures';
import { makePool, poolKeys } from './fixtures';

const BASE = 'http://localhost';

function admin(path: string, init: Parameters<typeof jsonRequest>[1] = {}): Request {
  return jsonRequest(`${BASE}${path}`, { ...init, headers: { ...adminHeaders(), ...init.headers } });
}

function ctx(id: string, credentialId?: string): { params: Promise<{ id: string; credentialId?: string }> } {
  return { params: Promise.resolve(credentialId ? { id, credentialId } : { id }) };
}

beforeEach(() => {
  prepareTestEnv();
  // The route-level cases count one upstream call per key: the real-call leg is exercised
  // by `probe.test.ts` and turned off here unless a case asks for it explicitly.
  process.env.CREDENTIAL_PROBE_INFERENCE = 'off';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET/POST /providers/:id/credentials', () => {
  it('lists masked keys with a summary and pages with a cursor', async () => {
    const pool = makePool({ keyCount: 5 });
    const response = await listRoute.GET(
      admin(`/api/admin/providers/${pool.provider.id}/credentials?limit=2`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(response.status).toBe(200);
    const page = await readJson<{
      data: CredentialPublic[];
      nextCursor: string | null;
      summary: CredentialSummary;
    }>(response);
    expect(page.data).toHaveLength(2);
    expect(page.nextCursor).toEqual(expect.any(String));
    expect(page.summary).toMatchObject({ total: 5, enabled: 5, available: 5 });
    expect(page.data[0]?.maskedKey).toBe('sk-p…ghij');

    const next = await listRoute.GET(
      admin(
        `/api/admin/providers/${pool.provider.id}/credentials?limit=10&cursor=${page.nextCursor}`,
        { method: 'GET' },
      ),
      ctx(pool.provider.id),
    );
    expect((await readJson<{ data: unknown[] }>(next)).data).toHaveLength(3);
  });

  it('answers 400 for a bad query and 404 for an unknown provider', async () => {
    const pool = makePool({ keyCount: 1 });
    const bad = await listRoute.GET(
      admin(`/api/admin/providers/${pool.provider.id}/credentials?status=weird`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(bad.status).toBe(400);
    const missing = await listRoute.GET(
      admin('/api/admin/providers/nope/credentials', { method: 'GET' }),
      ctx('nope'),
    );
    expect(missing.status).toBe(404);
  });

  it('adds a key (201), refuses a duplicate (400) and never echoes the secret', async () => {
    const pool = makePool({ keyCount: 0, keys: [] });
    const key = poolKeys(1, 'sk-added')[0] as string;
    const created = await listRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/credentials`, { body: { apiKey: key, label: 'Added' } }),
      ctx(pool.provider.id),
    );
    expect(created.status).toBe(201);
    const text = JSON.stringify(await readJson(created));
    expect(text).toContain('Added');
    expect(text).not.toContain(key);

    const duplicate = await listRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/credentials`, { body: { apiKey: key } }),
      ctx(pool.provider.id),
    );
    expect(duplicate.status).toBe(400);
  });

  it('is admin only', async () => {
    const pool = makePool({ keyCount: 1 });
    const anonymous = await listRoute.GET(
      jsonRequest(`${BASE}/api/admin/providers/${pool.provider.id}/credentials`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect(anonymous.status).toBe(401);
    const member = await listRoute.GET(
      jsonRequest(`${BASE}/api/admin/providers/${pool.provider.id}/credentials`, {
        method: 'GET',
        headers: memberHeaders(createMemberUser()),
      }),
      ctx(pool.provider.id),
    );
    expect(member.status).toBe(403);
  });
});

describe('/providers/:id/credentials/:credentialId', () => {
  it('reads, patches and deletes, and hides credentials of other providers', async () => {
    const pool = makePool({ keyCount: 2 });
    const other = makePool({ keyCount: 1, name: 'other', baseUrl: 'https://o.test', keys: poolKeys(1, 'sk-o') });
    const id = pool.ids[0] as string;
    const path = `/api/admin/providers/${pool.provider.id}/credentials/${id}`;

    const patched = await oneRoute.PATCH(
      admin(path, { method: 'PATCH', body: { label: 'Primary', enabled: false } }),
      ctx(pool.provider.id, id),
    );
    expect((await readJson<{ data: CredentialPublic }>(patched)).data).toMatchObject({
      label: 'Primary',
      enabled: false,
      availability: 'disabled',
    });

    const foreign = await oneRoute.GET(
      admin(`/api/admin/providers/${pool.provider.id}/credentials/${other.ids[0]}`, { method: 'GET' }),
      ctx(pool.provider.id, other.ids[0] as string),
    );
    expect(foreign.status).toBe(404);

    const removed = await oneRoute.DELETE(admin(path, { method: 'DELETE' }), ctx(pool.provider.id, id));
    expect(removed.status).toBe(200);
    // The delete names the recycle-bin batch and the moment its undo window closes.
    const answer = await readJson<{
      data: { id: string; batchId: string | null; restorableUntil: string };
    }>(removed);
    expect(answer.data.id).toBe(id);
    expect(answer.data.batchId).toEqual(expect.any(String));
    expect(Date.parse(answer.data.restorableUntil)).toBeGreaterThan(Date.now());
    const again = await oneRoute.DELETE(admin(path, { method: 'DELETE' }), ctx(pool.provider.id, id));
    expect(again.status).toBe(404);
  });

  it('answers 400 for a malformed patch', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    const response = await oneRoute.PATCH(
      admin(`/api/admin/providers/${pool.provider.id}/credentials/${id}`, {
        method: 'PATCH',
        body: { enabled: 'yes' },
      }),
      ctx(pool.provider.id, id),
    );
    expect(response.status).toBe(400);
  });
});

describe('POST /credentials/import and /credentials/bulk', () => {
  it('previews with 200 and imports with 201', async () => {
    const pool = makePool({ keyCount: 0, keys: [] });
    const text = `# keys\n${poolKeys(3, 'sk-file').join('\n')}\nbad line\n`;
    const path = `/api/admin/providers/${pool.provider.id}/credentials/import`;

    const preview = await importRoute.POST(admin(path, { body: { text, dryRun: true } }), ctx(pool.provider.id));
    expect(preview.status).toBe(200);
    expect((await readJson<{ data: CredentialImportReport }>(preview)).data).toMatchObject({
      imported: 3,
      invalidTotal: 1,
    });

    const done = await importRoute.POST(admin(path, { body: { text } }), ctx(pool.provider.id));
    expect(done.status).toBe(201);
    const report = (await readJson<{ data: CredentialImportReport }>(done)).data;
    expect(report.credentialIds).toHaveLength(3);
    expect(JSON.stringify(report)).not.toContain('sk-file');
  });

  it('rejects a body over 2 MiB with 413 and an empty import with 400', async () => {
    const pool = makePool({ keyCount: 0, keys: [] });
    const path = `/api/admin/providers/${pool.provider.id}/credentials/import`;
    const huge = await importRoute.POST(
      admin(path, { body: { text: 'k'.repeat(2 * 1024 * 1024 + 10) } }),
      ctx(pool.provider.id),
    );
    expect(huge.status).toBe(413);
    const empty = await importRoute.POST(admin(path, { body: {} }), ctx(pool.provider.id));
    expect(empty.status).toBe(400);
  });

  it('applies a bulk action and reports ids that are not in the provider', async () => {
    const pool = makePool({ keyCount: 3 });
    const response = await bulkRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/credentials/bulk`, {
        body: { action: 'disable', ids: [pool.ids[0], pool.ids[1], 'ghost'] },
      }),
      ctx(pool.provider.id),
    );
    expect((await readJson<{ data: unknown }>(response)).data).toEqual({ affected: 2, missing: ['ghost'] });
  });
});

describe('testing credentials', () => {
  it('tests one key and returns the credential with the result', async () => {
    const pool = makePool({ keyCount: 1 });
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse({ error: 'no' }, 401)));
    const id = pool.ids[0] as string;
    const response = await testOneRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/credentials/${id}/test`),
      ctx(pool.provider.id, id),
    );
    expect(response.status).toBe(200);
    const { data } = await readJson<{ data: { credential: CredentialPublic; result: { health: string } } }>(response);
    expect(data.result.health).toBe('invalid');
    expect(data.credential.health).toBe('invalid');
  });

  it('takes a bodyless POST the node runtime delivers as an empty stream', async () => {
    const pool = makePool({ keyCount: 1 });
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse({ error: 'no' }, 401)));
    const id = pool.ids[0] as string;
    const path = `/api/admin/providers/${pool.provider.id}/credentials/${id}/test`;
    // `inference` is optional and the console posts no body, but Next builds the handler's
    // Request out of the request's `IncomingMessage`: an absent body therefore arrives as an
    // EMPTY STREAM, not as `body === null`. A parser that trusts `body === null` answers 400
    // to every "Test" click in production while every unit test (a bodyless WHATWG Request)
    // still passes - which is exactly why this case exists.
    const emptyStream = new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: adminHeaders(),
      body: new ReadableStream<Uint8Array>({ start: (controller) => controller.close() }),
      duplex: 'half',
    } as RequestInit);
    const accepted = await testOneRoute.POST(emptyStream, ctx(pool.provider.id, id));
    expect(accepted.status).toBe(200);
    const body = await readJson<{ data: { result: { health: string } } }>(accepted);
    expect(body.data.result.health).toBe('invalid');

    // A body that IS there still has to be honest JSON of an object.
    const junk = await testOneRoute.POST(
      new Request(`${BASE}${path}`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'content-type': 'application/json' },
        body: '{not json',
      }),
      ctx(pool.provider.id, id),
    );
    expect(junk.status).toBe(400);
  });

  it('answers 409 while a test of the same key is still running', async () => {
    const pool = makePool({ keyCount: 1 });
    const id = pool.ids[0] as string;
    let release: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    const path = `/api/admin/providers/${pool.provider.id}/credentials/${id}/test`;
    const first = testOneRoute.POST(admin(path), ctx(pool.provider.id, id));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await testOneRoute.POST(admin(path), ctx(pool.provider.id, id));
    expect(second.status).toBe(409);
    release(new Response('{"data":[]}', { status: 200 }));
    expect((await first).status).toBe(200);
  });

  it('batch-tests up to 25 keys and validates the request', async () => {
    const pool = makePool({ keyCount: 3 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":[]}', { status: 200 })));
    const path = `/api/admin/providers/${pool.provider.id}/credentials/test`;
    const done = await testBatchRoute.POST(
      admin(path, { body: { ids: pool.ids, mode: 'parallel', concurrency: 2 } }),
      ctx(pool.provider.id),
    );
    expect((await readJson<{ data: { summary: unknown } }>(done)).data.summary).toEqual({
      ok: 3,
      failed: 0,
      inconclusive: 0,
      exhausted: 0,
    });
    const tooMany = await testBatchRoute.POST(
      admin(path, { body: { ids: Array.from({ length: 26 }, (_, i) => `id${i}`) } }),
      ctx(pool.provider.id),
    );
    expect(tooMany.status).toBe(400);
  });

  it('tests a provider through its pool and says when there is nothing to test with', async () => {
    const empty = makePool({ keyCount: 0, keys: [] });
    const none = await providerTestRoute.POST(
      admin(`/api/admin/providers/${empty.provider.id}/test`),
      ctx(empty.provider.id),
    );
    expect((await readJson<{ data: { ok: boolean; attempts: number } }>(none)).data).toMatchObject({
      ok: false,
      attempts: 0,
    });

    const pool = makePool({ keyCount: 2, name: 'tested', baseUrl: 'https://t.test', keys: poolKeys(2, 'sk-t') });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse({ error: 'bad' }, 401))
      .mockResolvedValueOnce(new Response('{"data":[]}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await providerTestRoute.POST(
      admin(`/api/admin/providers/${pool.provider.id}/test`),
      ctx(pool.provider.id),
    );
    expect((await readJson<{ data: { ok: boolean; attempts: number; credentialId: string } }>(response)).data).toMatchObject({
      ok: true,
      attempts: 2,
      credentialId: pool.ids[1],
    });
  });
});

describe('providers API x the pool', () => {
  it('creates a provider with several keys and the pool settings in one call', async () => {
    const keys = poolKeys(3, 'sk-create');
    const response = await providersRoute.POST(
      admin('/api/admin/providers', {
        body: {
          name: 'many',
          protocol: 'openai',
          baseUrl: 'https://api.example.com',
          apiKeys: keys,
          keyStrategy: 'random',
          keyMaxAttempts: 4,
        },
      }),
    );
    const { data } = await readJson<{ data: { keyStrategy: string; keyMaxAttempts: number; credentials: CredentialSummary } }>(response);
    expect(data).toMatchObject({ keyStrategy: 'random', keyMaxAttempts: 4 });
    expect(data.credentials.total).toBe(3);
    expect(JSON.stringify(data)).not.toContain('sk-create');
  });
});

describe('no secret leaves through any admin or member surface', () => {
  it('keeps every pool key out of responses, logs and member data', async () => {
    const pool = makePool({ keyCount: 3, strategy: 'failover' });
    const bodies: string[] = [];
    const collect = async (response: Response): Promise<void> => {
      bodies.push(await response.text());
    };

    const upstream = recordingFetch([
      errorResponse({ error: { message: `invalid ${pool.keys[0]}` } }, 401),
      errorResponse({ error: { message: `quota ${pool.keys[1]} exhausted: insufficient_quota` } }, 429),
      new Response('{"id":"ok","model":"claude-3-haiku"}', { status: 200 }),
    ]);
    const body = { model: 'claude-3-haiku', messages: [] };
    const result = await relay({ protocol: 'anthropic', request: clientRequest('anthropic', body), body, fetchImpl: upstream });
    await collect(result.response);

    const base = `/api/admin/providers/${pool.provider.id}`;
    await collect(await listRoute.GET(admin(`${base}/credentials`, { method: 'GET' }), ctx(pool.provider.id)));
    for (const id of pool.ids) {
      await collect(await oneRoute.GET(admin(`${base}/credentials/${id}`, { method: 'GET' }), ctx(pool.provider.id, id as string)));
    }
    await collect(await providersRoute.GET(admin('/api/admin/providers', { method: 'GET' })));
    await collect(await adminLogsRoute.GET(admin('/api/admin/logs', { method: 'GET' })));
    await collect(await importRoute.POST(
      admin(`${base}/credentials/import`, { body: { text: `${pool.keys[0]}\nshort`, dryRun: true } }),
      ctx(pool.provider.id),
    ));
    await collect(await importRoute.POST(
      admin(`${base}/credentials/import`, { body: { text: `${pool.keys[0]}\nshort` } }),
      ctx(pool.provider.id),
    ));

    const everything = bodies.join('\n');
    for (const key of pool.keys) {
      expect(everything).not.toContain(key);
      expect(everything).not.toContain(key.slice(0, 14));
    }
    expect(everything).toContain('credentialLabel');
  });

  it('shows members neither which key served a request nor its label', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const member = createMemberUser();
    const created = createApiKeyForActor('mine', { userId: member.id, role: 'member' }, 'key-mine').public;
    const upstream = recordingFetch([errorResponse({ error: 'x' }, 500), new Response('{"id":"1"}', { status: 200 })]);
    const body = { model: 'claude-3-haiku', messages: [] };
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      apiKeyId: created.id,
      fetchImpl: upstream,
    });

    const { GET } = await import('@/app/api/me/logs/route');
    const response = await GET(
      jsonRequest(`${BASE}/api/me/logs`, { method: 'GET', headers: memberHeaders(member) }),
    );
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain('claude-3-haiku');
    expect(text).not.toMatch(/credential/i);
    expect(text).not.toContain(pool.ids[0] as string);
  });

  it('lists the models of a provider whose first key is dead', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const key = createApiKey('client', 'key-client');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse({ error: 'revoked' }, 401))
      .mockResolvedValueOnce(new Response('{"data":[{"id":"claude-live"}]}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, { method: 'GET', headers: { 'x-api-key': key.key } }),
    );
    const payload = await readJson<{ data: Array<{ id: string }> }>(response);
    expect(payload.data.map((entry) => entry.id)).toContain('claude-live');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(pool.ids).toHaveLength(2);
  });
});
