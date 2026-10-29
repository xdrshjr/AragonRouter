import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as keysIdRoute from '@/app/api/admin/keys/[id]/route';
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
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { closeDb } from '@/lib/db';
import { setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import type { ApiKeyCreated, ApiKeyPublic, ModelPublic, UserPublic } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  bootstrapAdmin,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-MODELS-WIRE / C-ME-KEYS-WIRE / C-USERS-TIER-WIRE wire contracts.
 *
 * The route inventory above proves the seven tier-routes *exist*; these cases prove the
 * handlers behind them answer the documented envelopes, so the console (tier-ui) and
 * the gateway (enforce) can rely on them. Everything runs against the real handlers and
 * a `:memory:` database - `fetch` is stubbed, no upstream is contacted.
 */
describe('tier wire API: catalog / grants / sync / self-service keys', () => {
  const BASE = 'http://localhost';

  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeDb();
  });

  interface GuardCase {
    name: string;
    run: (headers: Record<string, string>) => Promise<Response>;
  }

  /** One case per method of the six admin catalog routes (C-GUARD matrix). */
  function buildGuardCases(): GuardCase[] {
    return [
      {
        name: 'GET /admin/models',
        run: (headers) =>
          modelsRoute.GET(jsonRequest(`${BASE}/api/admin/models`, { method: 'GET', headers })),
      },
      {
        name: 'POST /admin/models',
        run: (headers) =>
          modelsRoute.POST(
            jsonRequest(`${BASE}/api/admin/models`, { body: { modelId: 'guard' }, headers }),
          ),
      },
      {
        name: 'PATCH /admin/models/[id]',
        run: (headers) =>
          modelRoute.PATCH(
            jsonRequest(`${BASE}/api/admin/models/x`, {
              method: 'PATCH',
              body: { enabled: false },
              headers,
            }),
            routeContext({ id: 'x' }),
          ),
      },
      {
        name: 'PUT /admin/models/[id]/grants',
        run: (headers) =>
          modelGrantsRoute.PUT(
            jsonRequest(`${BASE}/api/admin/models/x/grants`, {
              method: 'PUT',
              body: { tier: 'basic', allowed: false },
              headers,
            }),
            routeContext({ id: 'x' }),
          ),
      },
      {
        name: 'GET /admin/models/grants',
        run: (headers) =>
          modelsGrantsRoute.GET(
            jsonRequest(`${BASE}/api/admin/models/grants`, { method: 'GET', headers }),
          ),
      },
      {
        name: 'POST /admin/models/sync',
        run: (headers) =>
          modelsSyncRoute.POST(jsonRequest(`${BASE}/api/admin/models/sync`, { headers })),
      },
    ];
  }

  it('answers guest 401 and member 403 on every catalog endpoint', async () => {
    const member = createMemberUser('nope-member');
    const memberCookies = sessionHeadersFor(member.id);
    for (const testCase of buildGuardCases()) {
      const guest = await testCase.run({});
      expect(guest.status, `guest ${testCase.name}`).toBe(401);
      expect(await readJson(guest), `guest ${testCase.name}`).toEqual({
        error: { message: 'unauthorized' },
      });

      const forbidden = await testCase.run(memberCookies);
      expect(forbidden.status, `member ${testCase.name}`).toBe(403);
      expect(await readJson(forbidden), `member ${testCase.name}`).toEqual({
        error: { message: 'forbidden' },
      });
    }
  });

  it('answers guest 401 on the self-service key routes and lets a member through', async () => {
    const member = createMemberUser('self-service');
    const cookies = sessionHeadersFor(member.id);

    const guestList = await meKeysRoute.GET(jsonRequest(`${BASE}/api/me/keys`, { method: 'GET' }));
    expect(guestList.status).toBe(401);
    expect(await readJson(guestList)).toEqual({ error: { message: 'unauthorized' } });

    const guestCreate = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, { body: { name: 'guest' } }),
    );
    expect(guestCreate.status).toBe(401);

    const guestRevoke = await meKeyRoute.DELETE(
      jsonRequest(`${BASE}/api/me/keys/x`, { method: 'DELETE' }),
      routeContext({ id: 'x' }),
    );
    expect(guestRevoke.status).toBe(401);

    const own = await meKeysRoute.GET(
      jsonRequest(`${BASE}/api/me/keys`, { method: 'GET', headers: cookies }),
    );
    expect(own.status).toBe(200);
    expect(await readJson(own)).toEqual({ data: [] });
  });

  it('creates a catalog entry with all three grants open and 201', async () => {
    const response = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: '  claude-catalog  ', provider: 'anthropic', note: 'pinned' },
        headers: adminHeaders(),
      }),
    );
    expect(response.status).toBe(201);
    const model = (await readJson<{ data: ModelPublic }>(response)).data;
    expect(model.modelId).toBe('claude-catalog');
    expect(model.provider).toBe('anthropic');
    expect(model.note).toBe('pinned');
    expect(model.enabled).toBe(true);
    expect(model.grants).toEqual({ basic: true, standard: true, premium: true });

    const listed = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/admin/models`, { method: 'GET', headers: adminHeaders() }),
    );
    const list = (await readJson<{ data: ModelPublic[] }>(listed)).data;
    expect(list.map((entry) => entry.modelId)).toEqual(['claude-catalog']);

    const empty = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: '   ' },
        headers: adminHeaders(),
      }),
    );
    expect(empty.status).toBe(400);
    expect(JSON.stringify(await readJson(empty))).toContain('modelId');
  });

  it('reflects a single grant change in both catalog reads immediately', async () => {
    const created = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: 'gated-model', provider: 'openai' },
        headers: adminHeaders(),
      }),
    );
    const model = (await readJson<{ data: ModelPublic }>(created)).data;

    const put = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${model.id}/grants`, {
        method: 'PUT',
        body: { tier: 'standard', allowed: false },
        headers: adminHeaders(),
      }),
      routeContext({ id: model.id }),
    );
    expect(put.status).toBe(200);
    expect(await readJson(put)).toEqual({
      data: { modelId: 'gated-model', tier: 'standard', allowed: false },
    });

    const catalog = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/admin/models`, { method: 'GET', headers: adminHeaders() }),
    );
    const [entry] = (await readJson<{ data: ModelPublic[] }>(catalog)).data;
    expect(entry?.grants).toEqual({ basic: true, standard: false, premium: true });

    const byTier = await modelsGrantsRoute.GET(
      jsonRequest(`${BASE}/api/admin/models/grants`, { method: 'GET', headers: adminHeaders() }),
    );
    expect(await readJson(byTier)).toEqual({
      data: { basic: ['gated-model'], standard: [], premium: ['gated-model'] },
    });

    const badTier = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${model.id}/grants`, {
        method: 'PUT',
        body: { tier: 'platinum', allowed: true },
        headers: adminHeaders(),
      }),
      routeContext({ id: model.id }),
    );
    expect(badTier.status).toBe(400);

    const unknown = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/missing/grants`, {
        method: 'PUT',
        body: { tier: 'basic', allowed: true },
        headers: adminHeaders(),
      }),
      routeContext({ id: 'missing' }),
    );
    expect(unknown.status).toBe(404);

    // The entry is also addressable by its upstream `modelId` (the `[id]` segment),
    // which is the identifier a script or an operator naturally has at hand.
    const byModelId = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/gated-model/grants`, {
        method: 'PUT',
        body: { tier: 'premium', allowed: false },
        headers: adminHeaders(),
      }),
      routeContext({ id: 'gated-model' }),
    );
    expect(byModelId.status).toBe(200);
    expect(await readJson(byModelId)).toEqual({
      data: { modelId: 'gated-model', tier: 'premium', allowed: false },
    });
  });

  it('switches a model off without touching its grants, and a re-add keeps both', async () => {
    const created = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: 'toggle-me' },
        headers: adminHeaders(),
      }),
    );
    const model = (await readJson<{ data: ModelPublic }>(created)).data;
    await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${model.id}/grants`, {
        method: 'PUT',
        body: { tier: 'premium', allowed: false },
        headers: adminHeaders(),
      }),
      routeContext({ id: model.id }),
    );

    const disabled = await modelRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/models/${model.id}`, {
        method: 'PATCH',
        body: { enabled: false },
        headers: adminHeaders(),
      }),
      routeContext({ id: model.id }),
    );
    expect(disabled.status).toBe(200);
    const switchedOff = (await readJson<{ data: ModelPublic }>(disabled)).data;
    expect(switchedOff.enabled).toBe(false);
    expect(switchedOff.grants.premium).toBe(false);

    // A second POST (what "add" and "sync" both do) refreshes only `provider`.
    const again = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: 'toggle-me', provider: 'openai' },
        headers: adminHeaders(),
      }),
    );
    expect(again.status).toBe(201);
    const reAdded = (await readJson<{ data: ModelPublic }>(again)).data;
    expect(reAdded.id).toBe(model.id);
    expect(reAdded.provider).toBe('openai');
    expect(reAdded.enabled).toBe(false);
    expect(reAdded.grants).toEqual({ basic: true, standard: true, premium: false });

    const notBoolean = await modelRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/models/${model.id}`, {
        method: 'PATCH',
        body: { enabled: 'false' },
        headers: adminHeaders(),
      }),
      routeContext({ id: model.id }),
    );
    expect(notBoolean.status).toBe(400);

    const missing = await modelRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/models/missing`, {
        method: 'PATCH',
        body: { enabled: false },
        headers: adminHeaders(),
      }),
      routeContext({ id: 'missing' }),
    );
    expect(missing.status).toBe(404);
  });

  it('syncs upstream models concurrently, keeps grants and reports a failed provider', async () => {
    createProvider({
      name: 'alpha',
      protocol: 'anthropic',
      baseUrl: 'http://alpha.test',
      apiKey: 'sk-alpha-secret-value',
    });
    createProvider({
      name: 'beta',
      protocol: 'openai',
      baseUrl: 'http://beta.test',
      apiKey: 'sk-beta-secret-value',
    });
    // An operator already closed one tier for a model that the sync will meet again.
    const existing = upsertModel({ modelId: 'shared-model', provider: 'legacy' });
    setTierGrant('shared-model', 'basic', false);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('http://alpha.test')) {
        return new Response(
          JSON.stringify({ object: 'list', data: [{ id: 'shared-model' }, { id: 'alpha-only' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('upstream exploded', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await modelsSyncRoute.POST(
      jsonRequest(`${BASE}/api/admin/models/sync`, { headers: adminHeaders() }),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('sk-alpha');
    expect(text).not.toContain('sk-beta');
    expect(JSON.parse(text)).toEqual({
      data: { added: 1, updated: 1, failedProviders: ['beta'] },
    });
    // One request per enabled provider: one failure never cancels the other.
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const catalog = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/admin/models`, { method: 'GET', headers: adminHeaders() }),
    );
    const models = (await readJson<{ data: ModelPublic[] }>(catalog)).data;
    const shared = models.find((entry) => entry.modelId === 'shared-model');
    expect(shared?.id).toBe(existing.id);
    // `provider` was refreshed; the closed grant and the enable flag were not reset.
    expect(shared?.provider).toBe('alpha');
    expect(shared?.grants).toEqual({ basic: false, standard: true, premium: true });
    expect(shared?.enabled).toBe(true);
    const added = models.find((entry) => entry.modelId === 'alpha-only');
    expect(added?.grants).toEqual({ basic: true, standard: true, premium: true });
  });

  it('scopes self-service keys to the caller and hides foreign keys behind 404', async () => {
    const alice = createMemberUser('alice');
    const bob = createMemberUser('bob');
    const aliceCookies = sessionHeadersFor(alice.id);
    const bobCookies = sessionHeadersFor(bob.id);

    const created = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, { body: { name: 'alice-cli' }, headers: aliceCookies }),
    );
    expect(created.status).toBe(201);
    const key = (await readJson<{ data: ApiKeyCreated }>(created)).data;
    expect(key.key).toMatch(/^ar-[0-9a-f]{32}$/);
    expect(key.ownerUserId).toBe(alice.id);
    expect(key.ownerUsername).toBe(alice.username);

    const aliceListResponse = await meKeysRoute.GET(
      jsonRequest(`${BASE}/api/me/keys`, { method: 'GET', headers: aliceCookies }),
    );
    const aliceListText = await aliceListResponse.text();
    const aliceList = (JSON.parse(aliceListText) as { data: ApiKeyPublic[] }).data;
    expect(aliceList.map((entry) => entry.id)).toEqual([key.id]);
    // The listing never carries the plaintext key (only the creation response does).
    expect(aliceListText).not.toContain(key.key);

    const bobList = await meKeysRoute.GET(
      jsonRequest(`${BASE}/api/me/keys`, { method: 'GET', headers: bobCookies }),
    );
    expect((await readJson<{ data: ApiKeyPublic[] }>(bobList)).data).toEqual([]);

    const foreign = await meKeyRoute.DELETE(
      jsonRequest(`${BASE}/api/me/keys/${key.id}`, { method: 'DELETE', headers: bobCookies }),
      routeContext({ id: key.id }),
    );
    expect(foreign.status).toBe(404);

    const own = await meKeyRoute.DELETE(
      jsonRequest(`${BASE}/api/me/keys/${key.id}`, { method: 'DELETE', headers: aliceCookies }),
      routeContext({ id: key.id }),
    );
    expect(own.status).toBe(200);
    expect(await readJson(own)).toEqual({ data: { ok: true } });

    // An admin using the self-service route gets a key of its own, not a system key.
    const admin = bootstrapAdmin();
    const adminKey = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, { body: { name: 'admin-own' }, headers: adminHeaders() }),
    );
    expect((await readJson<{ data: ApiKeyCreated }>(adminKey)).data.ownerUserId).toBe(admin.id);
  });

  it('keeps the admin key surface additive: owner fields only, system keys unchanged', async () => {
    const member = createMemberUser('key-owner');
    const delegated = await keysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, {
        body: { name: 'delegated', ownerUserId: member.id },
        headers: adminHeaders(),
      }),
    );
    expect(delegated.status).toBe(200);
    const key = (await readJson<{ data: ApiKeyCreated }>(delegated)).data;
    expect(key.ownerUserId).toBe(member.id);
    expect(key.ownerUsername).toBe(member.username);
    const legacyFields = ['id', 'name', 'keyPrefix', 'createdAt', 'lastUsedAt', 'revokedAt', 'key'];
    for (const field of legacyFields) {
      expect(key, field).toHaveProperty(field);
    }

    // The pre-C-OWNERSHIP call `{name}` still mints a system level key.
    const system = await keysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, { body: { name: 'system' }, headers: adminHeaders() }),
    );
    expect(system.status).toBe(200);
    const systemKey = (await readJson<{ data: ApiKeyCreated }>(system)).data;
    expect(systemKey.ownerUserId).toBeNull();
    expect(systemKey.ownerUsername).toBeNull();

    const badOwner = await keysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, {
        body: { name: 'nobody', ownerUserId: 42 },
        headers: adminHeaders(),
      }),
    );
    expect(badOwner.status).toBe(400);

    const unknownOwner = await keysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, {
        body: { name: 'nobody', ownerUserId: 'no-such-account' },
        headers: adminHeaders(),
      }),
    );
    expect(unknownOwner.status).toBe(400);

    const one = await keysIdRoute.GET(
      jsonRequest(`${BASE}/api/admin/keys/${key.id}`, { method: 'GET', headers: adminHeaders() }),
      routeContext({ id: key.id }),
    );
    expect((await readJson<{ data: ApiKeyPublic }>(one)).data.ownerUserId).toBe(member.id);

    const revoked = await keysIdRoute.DELETE(
      jsonRequest(`${BASE}/api/admin/keys/${key.id}`, {
        method: 'DELETE',
        headers: adminHeaders(),
      }),
      routeContext({ id: key.id }),
    );
    expect(revoked.status).toBe(200);
    expect(await readJson(revoked)).toEqual({ data: { id: key.id } });
  });

  it('accepts tier on create and patch, rejects an illegal plan with 400', async () => {
    const created = await usersRoute.POST(
      jsonRequest(`${BASE}/api/admin/users`, {
        body: { username: 'tier-premium', password: TEST_MEMBER_PASSWORD, tier: 'premium' },
        headers: adminHeaders(),
      }),
    );
    expect(created.status).toBe(201);
    const premium = (await readJson<{ data: UserPublic }>(created)).data;
    expect(premium.tier).toBe('premium');

    const defaulted = await usersRoute.POST(
      jsonRequest(`${BASE}/api/admin/users`, {
        body: { username: 'tier-default', password: TEST_MEMBER_PASSWORD },
        headers: adminHeaders(),
      }),
    );
    expect((await readJson<{ data: UserPublic }>(defaulted)).data.tier).toBe('basic');

    const illegal = await usersRoute.POST(
      jsonRequest(`${BASE}/api/admin/users`, {
        body: { username: 'tier-bogus', password: TEST_MEMBER_PASSWORD, tier: 'gold' },
        headers: adminHeaders(),
      }),
    );
    expect(illegal.status).toBe(400);
    expect(JSON.stringify(await readJson(illegal))).toContain('tier');

    const patched = await userRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/users/${premium.id}`, {
        method: 'PATCH',
        body: { tier: 'standard' },
        headers: adminHeaders(),
      }),
      routeContext({ id: premium.id }),
    );
    expect(patched.status).toBe(200);
    expect((await readJson<{ data: UserPublic }>(patched)).data.tier).toBe('standard');

    const badPatch = await userRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/users/${premium.id}`, {
        method: 'PATCH',
        body: { tier: null },
        headers: adminHeaders(),
      }),
      routeContext({ id: premium.id }),
    );
    expect(badPatch.status).toBe(400);

    const filtered = await usersRoute.GET(
      jsonRequest(`${BASE}/api/admin/users?tier=standard`, {
        method: 'GET',
        headers: adminHeaders(),
      }),
    );
    const page = (await readJson<{ data: UserPublic[] }>(filtered)).data;
    expect(page.map((entry) => entry.username)).toEqual(['tier-premium']);

    const badFilter = await usersRoute.GET(
      jsonRequest(`${BASE}/api/admin/users?tier=gold`, { method: 'GET', headers: adminHeaders() }),
    );
    expect(badFilter.status).toBe(400);
  });

  /**
   * Acceptance line 3: `PATCH enabled=false` must drop the model from the *client* list,
   * not merely flip a column. The toggle lives here, the listing belongs to C-ENFORCE, so
   * this case pins that seam: the real PATCH handler, then the real list handler for an
   * unrestricted system key and for a tier-limited member key.
   */
  it('drops a model switched off in the catalog from the client-visible list', async () => {
    createProvider({
      name: 'alpha', protocol: 'anthropic', baseUrl: 'http://alpha.test', apiKey: 'sk-alpha',
    });
    const listed = { object: 'list', data: [{ id: 'toggle-wire' }, { id: 'kept' }] };
    const upstream = { status: 200, headers: { 'content-type': 'application/json' } };
    const respond = async () => new Response(JSON.stringify(listed), upstream);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(respond));

    const created = await modelsRoute.POST(
      jsonRequest(`${BASE}/api/admin/models`, {
        body: { modelId: 'toggle-wire' },
        headers: adminHeaders(),
      }),
    );
    expect(created.status).toBe(201);
    const model = (await readJson<{ data: ModelPublic }>(created)).data;

    const member = createMemberUser('toggle-wire-member');
    const memberActor = { userId: member.id, role: 'member' as const };
    const systemKey = createApiKey('list system', 'key-toggle-system').key;
    const memberKey = createApiKeyForActor('list member', memberActor, 'key-toggle-member').key;

    const visibleIds = async (apiKey: string): Promise<string[]> => {
      const response = await clientModelsRoute.GET(
        jsonRequest(`${BASE}/api/v1/models`, { method: 'GET', headers: { 'x-api-key': apiKey } }),
      );
      expect(response.status).toBe(200);
      return (await readJson<{ data: { id: string }[] }>(response)).data.map((row) => row.id);
    };
    const switchModel = (enabled: boolean) =>
      modelRoute.PATCH(
        jsonRequest(`${BASE}/api/admin/models/${model.id}`, {
          method: 'PATCH', body: { enabled }, headers: adminHeaders(),
        }),
        routeContext({ id: model.id }),
      );

    expect(await visibleIds(systemKey)).toEqual(['toggle-wire', 'kept']);
    expect(await visibleIds(memberKey)).toEqual(['toggle-wire', 'kept']);

    expect((await switchModel(false)).status).toBe(200);
    // Gone for every credential; the grant matrix is untouched (an instance-wide switch).
    expect(await visibleIds(systemKey)).toEqual(['kept']);
    expect(await visibleIds(memberKey)).toEqual(['kept']);

    expect((await switchModel(true)).status).toBe(200);
    expect(await visibleIds(systemKey)).toEqual(['toggle-wire', 'kept']);
  });
});
