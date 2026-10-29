import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as keysRoute from '@/app/api/admin/keys/route';
import * as modelRoute from '@/app/api/admin/models/[id]/route';
import * as modelGrantsRoute from '@/app/api/admin/models/[id]/grants/route';
import * as modelsGrantsRoute from '@/app/api/admin/models/grants/route';
import * as modelsRoute from '@/app/api/admin/models/route';
import * as modelsSyncRoute from '@/app/api/admin/models/sync/route';
import * as usersRoute from '@/app/api/admin/users/route';
import * as userRoute from '@/app/api/admin/users/[id]/route';
import * as meKeyRoute from '@/app/api/me/keys/[id]/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as clientModelsRoute from '@/app/api/v1/models/route';
import { closeDb } from '@/lib/db';
import { createProvider } from '@/lib/providers';
import type { ApiKeyCreated, ApiKeyPublic, ModelPublic, UserPublic } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * tier-api hardening: the boundaries the wire contracts name but the acceptance list
 * only samples once.
 *
 * Every case drives the *real* route handlers against a `:memory:` database and a
 * stubbed `fetch`, so what is pinned here is the shipped behaviour of the HTTP layer
 * (input boundaries, sync semantics, self-service scope, credential hygiene) and the
 * seams the neighbouring work packages consume: tier-core (catalog/grants/keys) and
 * enforce (the `/v1/models` filter).
 */
describe('tier wire API hardening: boundaries, sync semantics, self-service scope', () => {
  const BASE = 'http://localhost';

  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeDb();
  });

  /** Call an admin endpoint with a real session cookie. */
  function callAdmin(path: string, init: { method?: string; body?: unknown } = {}): Request {
    return jsonRequest(`${BASE}${path}`, { ...init, headers: adminHeaders() });
  }

  /** Seed one upstream row: the sync and enforcement cases only need these four fields. */
  function seedProvider(
    name: string,
    protocol: 'anthropic' | 'openai',
    baseUrl: string,
    apiKey: string,
  ): void {
    createProvider({ name, protocol, baseUrl, apiKey });
  }

  /** `PUT /api/admin/models/[id]/grants` through the handler. */
  function putGrant(modelId: string, body: unknown): Promise<Response> {
    return modelGrantsRoute.PUT(
      callAdmin(`/api/admin/models/${modelId}/grants`, { method: 'PUT', body }),
      routeContext({ id: modelId }),
    );
  }

  /** `GET /api/admin/models/grants` through the handler (the by-tier matrix read). */
  function grantsByTier(): Promise<Response> {
    return modelsGrantsRoute.GET(callAdmin('/api/admin/models/grants', { method: 'GET' }));
  }

  /** `GET /api/me/keys` through the handler, as whoever the headers belong to. */
  function myKeys(headers: Record<string, string>): Promise<Response> {
    return meKeysRoute.GET(jsonRequest(`${BASE}/api/me/keys`, { method: 'GET', headers }));
  }

  /** `GET /api/admin/models` through the handler (the read tier-ui depends on). */
  async function catalog(): Promise<ModelPublic[]> {
    const response = await modelsRoute.GET(callAdmin('/api/admin/models', { method: 'GET' }));
    expect(response.status).toBe(200);
    return (await readJson<{ data: ModelPublic[] }>(response)).data;
  }

  it('rejects a malformed catalog body at the boundary and stores nothing', async () => {
    expect(await catalog()).toEqual([]);

    for (const body of [
      { modelId: 42 },
      { modelId: 'ok-model', provider: 5 },
      { modelId: 'ok-model', note: 'n'.repeat(501) },
      {},
    ]) {
      const response = await modelsRoute.POST(callAdmin('/api/admin/models', { body }));
      expect(response.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      const payload = await readJson<{ error: { message: string } }>(response);
      expect(payload.error.message.length).toBeGreaterThan(0);
    }

    // A half-valid body must not create a row on the way to its 400.
    expect(await catalog()).toEqual([]);
  });

  it('refuses a half-valid grant write and leaves both matrix reads intact', async () => {
    const created = await modelsRoute.POST(
      callAdmin('/api/admin/models', { body: { modelId: 'matrix-model' } }),
    );
    const model = (await readJson<{ data: ModelPublic }>(created)).data;

    const badAllowed = await putGrant(model.id, { tier: 'basic', allowed: 'false' });
    expect(badAllowed.status).toBe(400);

    const noTier = await putGrant(model.id, { allowed: false });
    expect(noTier.status).toBe(400);

    const [entry] = await catalog();
    expect(entry?.grants).toEqual({ basic: true, standard: true, premium: true });

    const byTier = await grantsByTier();
    expect(await readJson(byTier)).toEqual({
      data: {
        basic: ['matrix-model'],
        standard: ['matrix-model'],
        premium: ['matrix-model'],
      },
    });
  });

  it('syncs every enabled upstream in parallel and skips a disabled one', async () => {
    seedProvider('alpha', 'anthropic', 'http://alpha.test', 'sk-alpha-secret');
    seedProvider('beta', 'openai', 'http://beta.test', 'sk-beta-secret');
    createProvider({
      name: 'gamma',
      protocol: 'openai',
      baseUrl: 'http://gamma.test',
      apiKey: 'sk-gamma-secret',
      enabled: false,
    });

    const hosts: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        hosts.push(new URL(url).host);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        const modelId = url.startsWith('http://alpha.test') ? 'alpha-model' : 'beta-model';
        return new Response(JSON.stringify({ object: 'list', data: [{ id: modelId }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const response = await modelsSyncRoute.POST(callAdmin('/api/admin/models/sync'));
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({
      data: { added: 2, updated: 0, failedProviders: [] },
    });
    // The disabled upstream is never contacted; the two enabled ones were in flight
    // together (a sequential implementation would never exceed 1).
    expect(hosts.sort()).toEqual(['alpha.test', 'beta.test']);
    expect(maxInFlight).toBe(2);
    expect((await catalog()).map((entry) => entry.modelId).sort()).toEqual([
      'alpha-model',
      'beta-model',
    ]);
  });

  it('reports every failed upstream by name and writes nothing when all of them fail', async () => {
    seedProvider('zulu', 'anthropic', 'http://zulu.test', 'sk-zulu-secret-value');
    seedProvider('alpha', 'openai', 'http://alpha.test', 'sk-alpha-secret-value');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('http://zulu.test')) {
          return new Response('upstream exploded for sk-zulu-secret-value', { status: 500 });
        }
        // A reachable upstream with an unusable payload is a failure too, not a crash.
        return new Response(JSON.stringify({ object: 'list', data: 'not-an-array' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const response = await modelsSyncRoute.POST(callAdmin('/api/admin/models/sync'));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      data: { added: 0, updated: 0, failedProviders: ['alpha', 'zulu'] },
    });
    // Providers are named; their credentials and response bodies never are.
    expect(text).not.toContain('sk-');
    expect(text).not.toContain('exploded');
    expect(await catalog()).toEqual([]);
  });

  it('never re-enables a switched-off model and skips ids the catalog cannot hold', async () => {
    seedProvider('alpha', 'anthropic', 'http://alpha.test', 'sk-alpha-secret');
    const created = await modelsRoute.POST(
      callAdmin('/api/admin/models', { body: { modelId: 'off-model', note: 'hand written' } }),
    );
    const model = (await readJson<{ data: ModelPublic }>(created)).data;
    await putGrant(model.id, { tier: 'premium', allowed: false });
    expect(
      (
        await modelRoute.PATCH(
          callAdmin(`/api/admin/models/${model.id}`, { method: 'PATCH', body: { enabled: false } }),
          routeContext({ id: model.id }),
        )
      ).status,
    ).toBe(200);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: 'off-model' },
              { id: '   ' },
              { id: 'x'.repeat(201) },
              42,
              null,
              { id: 'fresh-model' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    const response = await modelsSyncRoute.POST(callAdmin('/api/admin/models/sync'));
    expect(await readJson(response)).toEqual({
      data: { added: 1, updated: 1, failedProviders: [] },
    });

    const models = await catalog();
    const off = models.find((entry) => entry.modelId === 'off-model');
    expect(off?.id).toBe(model.id);
    expect(off?.enabled).toBe(false);
    expect(off?.note).toBe('hand written');
    expect(off?.grants).toEqual({ basic: true, standard: true, premium: false });
    expect(models.map((entry) => entry.modelId).sort()).toEqual(['fresh-model', 'off-model']);
  });

  it('ignores an ownerUserId in a self-service create body', async () => {
    const alice = createMemberUser('me-alice');
    const bob = createMemberUser('me-bob');
    const aliceHeaders = sessionHeadersFor(alice.id);

    const delegated = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, {
        headers: aliceHeaders,
        body: { name: 'sneaky', ownerUserId: bob.id },
      }),
    );
    expect(delegated.status).toBe(201);
    expect((await readJson<{ data: ApiKeyCreated }>(delegated)).data.ownerUserId).toBe(alice.id);

    // `ownerUserId: null` would mint a system key (unrestricted) on the admin surface;
    // here it must still belong to the caller.
    const systemAttempt = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, {
        headers: aliceHeaders,
        body: { name: 'system-attempt', ownerUserId: null },
      }),
    );
    expect((await readJson<{ data: ApiKeyCreated }>(systemAttempt)).data.ownerUserId).toBe(
      alice.id,
    );

    const bobList = await meKeysRoute.GET(
      jsonRequest(`${BASE}/api/me/keys`, { method: 'GET', headers: sessionHeadersFor(bob.id) }),
    );
    expect((await readJson<{ data: ApiKeyPublic[] }>(bobList)).data).toEqual([]);
  });

  it('refuses an unusable key name without leaving a row behind', async () => {
    const member = createMemberUser('me-name');
    const headers = sessionHeadersFor(member.id);

    for (const body of [{}, { name: '   ' }, { name: 42 }, { name: 'n'.repeat(65) }]) {
      const response = await meKeysRoute.POST(
        jsonRequest(`${BASE}/api/me/keys`, { headers, body }),
      );
      expect(response.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      const payload = await readJson<{ error: { message: string } }>(response);
      expect(payload.error.message.length).toBeGreaterThan(0);
    }

    const list = await myKeys(headers);
    expect(await readJson(list)).toEqual({ data: [] });
  });

  it('cannot see or revoke a system level key, and answers 404 for every foreign id', async () => {
    const member = createMemberUser('me-scope');
    const headers = sessionHeadersFor(member.id);
    const system = await keysRoute.POST(
      callAdmin('/api/admin/keys', { body: { name: 'instance-system' } }),
    );
    const systemKey = (await readJson<{ data: ApiKeyCreated }>(system)).data;
    expect(systemKey.ownerUserId).toBeNull();

    const list = await myKeys(headers);
    expect((await readJson<{ data: ApiKeyPublic[] }>(list)).data).toEqual([]);

    const foreign = await meKeyRoute.DELETE(
      jsonRequest(`${BASE}/api/me/keys/${systemKey.id}`, { method: 'DELETE', headers }),
      routeContext({ id: systemKey.id }),
    );
    expect(foreign.status).toBe(404);
    const foreignBody = await readJson(foreign);

    const missing = await meKeyRoute.DELETE(
      jsonRequest(`${BASE}/api/me/keys/no-such-key`, { method: 'DELETE', headers }),
      routeContext({ id: 'no-such-key' }),
    );
    expect(missing.status).toBe(404);
    // Identical answers: the endpoint is not an existence oracle.
    expect(await readJson(missing)).toEqual(foreignBody);

    const adminList = await keysRoute.GET(callAdmin('/api/admin/keys', { method: 'GET' }));
    const rows = (await readJson<{ data: ApiKeyPublic[] }>(adminList)).data;
    expect(rows.find((row) => row.id === systemKey.id)?.revokedAt).toBeNull();
  });

  it('revokes an own key idempotently', async () => {
    const member = createMemberUser('me-idem');
    const headers = sessionHeadersFor(member.id);
    const created = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, { headers, body: { name: 'idem' } }),
    );
    const key = (await readJson<{ data: ApiKeyCreated }>(created)).data;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await meKeyRoute.DELETE(
        jsonRequest(`${BASE}/api/me/keys/${key.id}`, { method: 'DELETE', headers }),
        routeContext({ id: key.id }),
      );
      expect(response.status, `attempt ${attempt}`).toBe(200);
      expect(await readJson(response)).toEqual({ data: { ok: true } });
    }
  });

  it('refuses a non-string tier on create and on patch', async () => {
    const member = createMemberUser('tier-gate');

    const created = await usersRoute.POST(
      callAdmin('/api/admin/users', {
        body: { username: 'tier-number', password: TEST_MEMBER_PASSWORD, tier: 1 },
      }),
    );
    expect(created.status).toBe(400);

    const patched = await userRoute.PATCH(
      callAdmin(`/api/admin/users/${member.id}`, { method: 'PATCH', body: { tier: 1 } }),
      routeContext({ id: member.id }),
    );
    expect(patched.status).toBe(400);

    const detail = await userRoute.GET(
      callAdmin(`/api/admin/users/${member.id}`, { method: 'GET' }),
      routeContext({ id: member.id }),
    );
    expect((await readJson<{ data: UserPublic }>(detail)).data.tier).toBe('basic');
  });

  it('never returns a hash, a digest or an upstream credential from these routes', async () => {
    seedProvider('alpha', 'anthropic', 'http://alpha.test', 'sk-alpha-secret-value');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [{ id: 'leak-model' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const member = createMemberUser('leak-member');
    const memberHeaders = sessionHeadersFor(member.id);

    await modelsRoute.POST(
      callAdmin('/api/admin/models', { body: { modelId: 'leak-model', provider: 'alpha' } }),
    );
    const minted = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, { headers: memberHeaders, body: { name: 'leak-key' } }),
    );
    const plaintext = (await readJson<{ data: ApiKeyCreated }>(minted)).data.key;

    const bodies = [
      await (await modelsRoute.GET(callAdmin('/api/admin/models', { method: 'GET' }))).text(),
      await (await grantsByTier()).text(),
      await (await modelsSyncRoute.POST(callAdmin('/api/admin/models/sync'))).text(),
      await (await myKeys(memberHeaders)).text(),
    ];
    for (const body of bodies) {
      expect(body).not.toMatch(/key_hash|keyHash|api_key_enc|encryptionKey/i);
      expect(body).not.toContain('sk-');
      // The plaintext key appears in the creation response only.
      expect(body).not.toContain(plaintext);
    }
  });

  it('carries a synced catalogue through the matrix into the client list', async () => {
    seedProvider('alpha', 'anthropic', 'http://alpha.test', 'sk-alpha-secret');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [{ id: 'wire-shared' }, { id: 'wire-premium' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const sync = await modelsSyncRoute.POST(callAdmin('/api/admin/models/sync'));
    expect(await readJson(sync)).toEqual({ data: { added: 2, updated: 0, failedProviders: [] } });

    const target = (await catalog()).find((entry) => entry.modelId === 'wire-premium');
    expect(target).toBeTruthy();
    const closed = await modelGrantsRoute.PUT(
      callAdmin(`/api/admin/models/${target?.id}/grants`, {
        method: 'PUT',
        body: { tier: 'basic', allowed: false },
      }),
      routeContext({ id: String(target?.id) }),
    );
    expect(closed.status).toBe(200);

    const byTier = await grantsByTier();
    expect(await readJson(byTier)).toEqual({
      data: {
        basic: ['wire-shared'],
        standard: ['wire-premium', 'wire-shared'],
        premium: ['wire-premium', 'wire-shared'],
      },
    });

    // A default (`basic`) member mints its own key and reads the filtered list: the
    // catalog the sync wrote is exactly what enforce then hides from that tier.
    const member = createMemberUser('wire-basic-member');
    const minted = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, {
        headers: sessionHeadersFor(member.id),
        body: { name: 'wire key' },
      }),
    );
    expect(minted.status).toBe(201);
    const plaintext = (await readJson<{ data: ApiKeyCreated }>(minted)).data.key;
    const listed = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, { method: 'GET', headers: { 'x-api-key': plaintext } }),
    );
    const ids = (await readJson<{ data: { id: string }[] }>(listed)).data
      .map((row) => row.id)
      .sort();
    expect(ids).toEqual(['wire-shared']);
  });
});
