import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as modelGrantsRoute from '@/app/api/admin/models/[id]/grants/route';
import * as modelRowRoute from '@/app/api/admin/models/[id]/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as modelsRoute from '@/app/api/v1/models/route';
import { revokeApiKey, createApiKey, createApiKeyForActor, type KeyActor } from '@/lib/apikeys';
import { execute } from '@/lib/db';
import {
  assertModelAllowedFor,
  findModelByModelId,
  resolveKeyAccess,
  setModelEnabled,
  setTierGrant,
  upsertModel,
} from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import { createUser, deleteUser, updateUser } from '@/lib/users';
import type { UserTier } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ENFORCE: `GET /api/v1/models` is filtered by the tier of the presented key.
 *
 * The list a client reads has to agree with what the relay would accept, otherwise a
 * client picks a model the entry point refuses. So the filtering uses the same verdict
 * (`assertModelAllowedFor`) as the relay, which also keeps the catalog's default-open
 * rule: an upstream model that was never added to the catalog stays visible.
 *
 * Unrestricted credentials (system level keys, keys owned by an admin) keep the old
 * "return everything" behaviour, and the degradation rule is unchanged: when no
 * upstream answers, the response is `200 {object:'list', data: []}`.
 */

const BASE = 'http://localhost';
const NOW = 1_700_000_000_000;

const UPSTREAM_MODELS = ['open-model', 'standard-closed', 'premium-only', 'not-in-catalog'];

interface ListPayload {
  object: string;
  data: Array<{ id: string; object: string; owned_by: string; provider: string }>;
}

function seedProviders(): void {
  createProvider({
    name: 'anthropic-main',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-ant-upstream-secret',
  });
  createProvider({
    name: 'openai-main',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-openai-upstream-secret',
  });
}

/**
 * Two catalog entries that narrow the matrix, and two that stay open:
 *  - `standard-closed` is closed for basic, so basic must not see it;
 *  - `premium-only` is closed for basic and standard.
 * `open-model` is in the catalog with all three grants intact; `not-in-catalog` was
 * never added at all, which the matrix treats as open.
 */
function seedCatalog(): void {
  upsertModel({ modelId: 'open-model' }, NOW);
  upsertModel({ modelId: 'standard-closed' }, NOW);
  upsertModel({ modelId: 'premium-only' }, NOW);
  setTierGrant('standard-closed', 'basic', false);
  setTierGrant('premium-only', 'basic', false);
  setTierGrant('premium-only', 'standard', false);
}

function stubUpstream(models: string[] = UPSTREAM_MODELS) {
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify({ data: models.map((id) => ({ id, object: 'model' })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function memberKey(tier: UserTier, username: string): { apiKey: string; userId: string } {
  const user = createUser({ username, password: TEST_MEMBER_PASSWORD, tier }, NOW);
  const actor: KeyActor = { userId: user.id, role: 'member' };
  const created = createApiKeyForActor('list key', actor, `key-${username}`, {}, NOW);
  return { apiKey: created.key, userId: user.id };
}

async function listModels(
  apiKey: string,
): Promise<{ response: Response; payload: ListPayload | null; ids: string[] }> {
  const response = await modelsRoute.GET(
    jsonRequest(`${BASE}/api/v1/models`, { method: 'GET', headers: { 'x-api-key': apiKey } }),
  );
  if (response.status !== 200) return { response, payload: null, ids: [] };
  const payload = await readJson<ListPayload>(response);
  return { response, payload, ids: payload.data.map((entry) => entry.id) };
}

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('models filter: one tier at a time', () => {
  it('shows a basic key only the models its tier may relay to', async () => {
    seedCatalog();
    seedProviders();
    const fetchMock = stubUpstream();
    const member = memberKey('basic', 'list-basic');

    const { response, ids } = await listModels(member.apiKey);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(ids).toEqual(['open-model', 'not-in-catalog']);
    // Both providers were still asked: filtering happens after the merge, not instead
    // of it, so an enabled upstream is never skipped.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows a standard key everything except the premium-only model', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('standard', 'list-standard');

    const { ids } = await listModels(member.apiKey);

    expect(ids).toEqual(['open-model', 'standard-closed', 'not-in-catalog']);
  });

  it('shows a premium key every model, including the premium-only one', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('premium', 'list-premium');

    const { ids } = await listModels(member.apiKey);

    expect(ids).toEqual(UPSTREAM_MODELS);
  });

  it('follows a tier change immediately', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('basic', 'list-moves');
    expect((await listModels(member.apiKey)).ids).toEqual(['open-model', 'not-in-catalog']);

    updateUser(member.userId, { tier: 'premium' }, NOW + 1_000);

    expect((await listModels(member.apiKey)).ids).toEqual(UPSTREAM_MODELS);
  });

  it('filters the aggregated list, keeping the merge order and de-duplication', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream(['premium-only', 'open-model', 'premium-only', 'not-in-catalog']);
    const member = memberKey('basic', 'list-order');

    const { ids } = await listModels(member.apiKey);

    // Two providers each returned the same four ids; the answer keeps first-seen order
    // and never repeats a model.
    expect(ids).toEqual(['open-model', 'not-in-catalog']);
  });
});

describe('models filter: unrestricted credentials still see everything', () => {
  it('returns every model for a system level key', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const system = createApiKey('system', 'key-list-system');

    const { response, ids } = await listModels(system.key);

    expect(response.status).toBe(200);
    expect(ids).toEqual(UPSTREAM_MODELS);
  });

  it('returns every model for an admin owned key', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const admin = createUser(
      { username: 'list-admin', password: TEST_MEMBER_PASSWORD, role: 'admin', tier: 'basic' },
      NOW,
    );
    const created = createApiKeyForActor(
      'admin key',
      { userId: admin.id, role: 'admin' },
      'key-list-admin',
      { ownerUserId: admin.id },
      NOW,
    );

    const { ids } = await listModels(created.key);

    expect(ids).toEqual(UPSTREAM_MODELS);
  });

  // RT-1: the key of a deleted account is refused outright instead of listing the lowest tier.
  it('refuses the key of a deleted account with the plain 401', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('premium', 'list-orphan');
    expect(deleteUser(member.userId)).toBe(true);

    const { response } = await listModels(member.apiKey);

    expect(response.status).toBe(401);
  });

  it('refuses the key of a disabled owner with the plain 401', async () => {
    seedCatalog();
    seedProviders();
    const fetchMock = stubUpstream();
    const member = memberKey('premium', 'list-disabled');
    updateUser(member.userId, { status: 'disabled' }, NOW + 1_000);

    const response = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': member.apiKey },
      }),
    );

    expect(response.status).toBe(401);
    expect(await readJson(response)).toEqual({
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('models filter: the catalog enabled switch', () => {
  it('hides a catalog entry that was turned off, for a restricted key', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream([...UPSTREAM_MODELS, 'retired-model']);
    const retired = upsertModel({ modelId: 'retired-model' }, NOW);
    setModelEnabled(retired.id, false);
    const member = memberKey('premium', 'list-retired-member');

    const { ids } = await listModels(member.apiKey);

    // A premium key may use every grant, so the only thing that can hide the entry is
    // the administrator's `enabled = false` switch.
    expect(ids).toEqual(UPSTREAM_MODELS);
  });

  it('hides a turned-off entry for a system level key too (every enabled model)', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream(['open-model', 'retired-model']);
    const retired = upsertModel({ modelId: 'retired-model' }, NOW);
    setModelEnabled(retired.id, false);
    const system = createApiKey('system', 'key-list-retired');

    const { ids } = await listModels(system.key);

    expect(ids).toEqual(['open-model']);
  });
});

describe('models filter: degradation and authentication are unchanged', () => {
  it('degrades to an empty list when every upstream is unreachable', async () => {
    seedCatalog();
    seedProviders();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new Error('connect ECONNREFUSED');
      }),
    );
    const member = memberKey('basic', 'list-offline');

    const { response, payload } = await listModels(member.apiKey);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(payload).toEqual({ object: 'list', data: [] });
  });

  it('degrades to an empty list when upstreams answer with an error', async () => {
    seedCatalog();
    seedProviders();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('nope', { status: 500 })),
    );
    const system = createApiKey('system', 'key-list-errors');

    const { response, ids } = await listModels(system.key);

    expect(response.status).toBe(200);
    expect(ids).toEqual([]);
  });

  it('degrades to an empty list when no provider is configured', async () => {
    seedCatalog();
    const member = memberKey('basic', 'list-no-provider');

    const { response, ids } = await listModels(member.apiKey);

    expect(response.status).toBe(200);
    expect(ids).toEqual([]);
  });

  it('requires a key before it lists anything', async () => {
    seedProviders();
    const fetchMock = stubUpstream();

    const anonymous = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, { method: 'GET' }),
    );

    expect(anonymous.status).toBe(401);
    expect(await readJson(anonymous)).toEqual({
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * Cross-module boundaries.
 *
 * The list is a consumer of two other packages: tier-api owns the admin wire that writes
 * the grant matrix and the `enabled` switch, and the credential wires (self service and
 * admin) own the keys whose owner decides the tier. Every case below goes through those
 * real route handlers first, so the list can never drift from what an operator just did.
 * ------------------------------------------------------------------ */

/** The catalog row id, i.e. what `GET /api/admin/models` publishes and `[id]` accepts. */
function catalogRowId(modelId: string): string {
  const model = findModelByModelId(modelId);
  if (!model) throw new Error(`model ${modelId} is not in the catalog`);
  return model.id;
}

describe('models filter: the admin wire drives the list (tier-api -> enforce)', () => {
  it('hides a model once an admin closes the cell, and re-shows it when reopened', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('basic', 'wire-list-basic');
    const system = createApiKey('system', 'key-wire-list-system');
    const admin = adminHeaders();
    const id = catalogRowId('open-model');

    expect((await listModels(member.apiKey)).ids).toEqual(['open-model', 'not-in-catalog']);

    const closed = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${id}/grants`, {
        method: 'PUT',
        headers: admin,
        body: { tier: 'basic', allowed: false },
      }),
      routeContext({ id }),
    );
    expect(closed.status).toBe(200);

    expect((await listModels(member.apiKey)).ids).toEqual(['not-in-catalog']);
    // The admin's own visibility is unchanged: the cell is a per-tier switch, not a ban.
    expect((await listModels(system.key)).ids).toEqual(UPSTREAM_MODELS);

    const reopened = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${id}/grants`, {
        method: 'PUT',
        headers: adminHeaders(),
        body: { tier: 'basic', allowed: true },
      }),
      routeContext({ id }),
    );
    expect(reopened.status).toBe(200);
    expect((await listModels(member.apiKey)).ids).toEqual(['open-model', 'not-in-catalog']);
  });

  it('hides a model the admin switched off, for every credential', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('premium', 'wire-list-disabled-member');
    const system = createApiKey('system', 'key-wire-list-disabled');
    const id = catalogRowId('open-model');

    const patched = await modelRowRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/models/${id}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: { enabled: false },
      }),
      routeContext({ id }),
    );
    expect(patched.status).toBe(200);
    expect((await readJson<{ data: { enabled: boolean } }>(patched)).data.enabled).toBe(false);

    expect((await listModels(member.apiKey)).ids).not.toContain('open-model');
    expect((await listModels(system.key)).ids).not.toContain('open-model');

    const restored = await modelRowRoute.PATCH(
      jsonRequest(`${BASE}/api/admin/models/${id}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: { enabled: true },
      }),
      routeContext({ id }),
    );
    expect(restored.status).toBe(200);
    expect((await listModels(system.key)).ids).toEqual(UPSTREAM_MODELS);
  });

  it('leaves the list unchanged when a member session tries to open a closed cell', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('basic', 'wire-list-guard');
    const id = catalogRowId('standard-closed');

    const attempt = await modelGrantsRoute.PUT(
      jsonRequest(`${BASE}/api/admin/models/${id}/grants`, {
        method: 'PUT',
        headers: sessionHeadersFor(member.userId),
        body: { tier: 'basic', allowed: true },
      }),
      routeContext({ id }),
    );

    expect(attempt.status).toBe(403);
    expect(await readJson(attempt)).toEqual({ error: { message: 'forbidden' } });
    expect((await listModels(member.apiKey)).ids).toEqual(['open-model', 'not-in-catalog']);
  });

  it('filters a key minted by POST /api/me/keys by its owner tier', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const user = createUser(
      { username: 'list-me-keys-basic', password: TEST_MEMBER_PASSWORD, tier: 'basic' },
      NOW,
    );

    const created = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, {
        headers: sessionHeadersFor(user.id),
        body: { name: 'my list key' },
      }),
    );
    expect(created.status).toBe(201);
    const payload = await readJson<{ data: { key: string; ownerUserId: string | null } }>(created);
    expect(payload.data.ownerUserId).toBe(user.id);

    expect((await listModels(payload.data.key)).ids).toEqual(['open-model', 'not-in-catalog']);

    updateUser(user.id, { tier: 'premium' }, NOW + 1_000);
    expect((await listModels(payload.data.key)).ids).toEqual(UPSTREAM_MODELS);
  });
});

describe('models filter: the list agrees with the relay verdict', () => {
  it('lists exactly the models the relay would accept, for every tier', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();

    for (const tier of ['basic', 'standard', 'premium'] as const) {
      const member = memberKey(tier, `agree-${tier}`);
      const { ids } = await listModels(member.apiKey);
      const access = resolveKeyAccess({ id: 'agreement-key', ownerUserId: member.userId });

      for (const upstreamId of UPSTREAM_MODELS) {
        expect(
          assertModelAllowedFor(access, upstreamId).ok,
          `${tier} tier / ${upstreamId} must be listed exactly when the relay accepts it`,
        ).toBe(ids.includes(upstreamId));
      }
    }
  });

  it('judges a padded upstream id by its cleaned name, never by the raw string', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream(['  premium-only  ', 'premium-only', 'open-model']);

    const basic = memberKey('basic', 'padded-basic');
    expect((await listModels(basic.apiKey)).ids).toEqual(['open-model']);

    // De-duplication is on the raw upstream id (unchanged behaviour), so a padded twin
    // survives as its own entry - it is still judged by the cleaned name above.
    const premium = memberKey('premium', 'padded-premium');
    expect((await listModels(premium.apiKey)).ids).toEqual([
      '  premium-only  ',
      'premium-only',
      'open-model',
    ]);
  });

  it('refuses a revoked key before it lists anything', async () => {
    seedCatalog();
    seedProviders();
    const fetchMock = stubUpstream();
    const member = memberKey('basic', 'list-revoked');
    expect(revokeApiKey('key-list-revoked')).toBe(true);

    const response = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': member.apiKey },
      }),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('models filter: a broken catalog degrades without widening a tier', () => {
  it('answers a C2 500 instead of an unfiltered list when the grants cannot be read', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const member = memberKey('basic', 'list-grants-down');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    execute('DROP TABLE model_tier_grants');

    const { response, payload } = await listModels(member.apiKey);

    expect(payload).toBeNull();
    expect(response.status).toBe(500);
    expect(await readJson(response)).toEqual({
      type: 'error',
      error: { type: 'api_error', message: 'internal error while resolving the key tier' },
    });
  });

  it('still answers an unrestricted key with the merged list', async () => {
    seedCatalog();
    seedProviders();
    stubUpstream();
    const system = createApiKey('system', 'key-list-grants-down');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    execute('DROP TABLE model_tier_grants');

    const { response, ids } = await listModels(system.key);

    expect(response.status).toBe(200);
    expect(ids).toEqual(UPSTREAM_MODELS);
  });
});
