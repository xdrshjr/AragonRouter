import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModelsRoute from '@/app/api/v1/models/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { setTierGrant } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import type { MyModelPublic } from '@/lib/types';
import {
  UPSTREAM_ANTHROPIC_KEY,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
} from '../test-helpers';
import { anthropicProvider, makeRoute, target } from './fixtures';

/**
 * C-ROUTE-RELAY on the read side: the two model lists.
 *
 * A route is a model name the gateway serves itself, so both lists must show it - with
 * the public name, the display label and the same tier rules every other entry obeys.
 * The DTO contracts are pinned key by key: `/api/v1/models` keeps its OpenAI list shape
 * and `/api/me/models` keeps the four fields it always had on a plain entry.
 */

const BASE = 'http://localhost';

interface ClientModelEntry {
  id: string;
  object: string;
  owned_by: string;
  provider: string;
  display_name?: string;
}

interface MyModelEntry extends MyModelPublic {
  kind?: 'route' | 'upstream';
}

/** Global fetch stub for the provider model discovery calls. */
function stubUpstreamModels(ids: string[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

describe('GET /api/v1/models: route entries', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('appends a route as an OpenAI model entry with its display name', async () => {
    const provider = createProvider({
      name: 'upstream-anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://anthropic.test',
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    makeRoute({
      publicModelId: 'pool-primary',
      displayName: 'Primary Pool',
      description: 'two claude targets',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    stubUpstreamModels(['claude-3-5-sonnet']);
    const key = createApiKey('models', 'key-client');

    const response = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': key.key },
      }),
    );

    expect(response.status).toBe(200);
    const payload = await readJson<{ object: string; data: ClientModelEntry[] }>(response);
    expect(payload.object).toBe('list');
    const routeEntry = payload.data.find((entry) => entry.id === 'pool-primary');
    expect(routeEntry).toEqual({
      id: 'pool-primary',
      object: 'model',
      owned_by: 'aragon',
      provider: 'route',
      display_name: 'Primary Pool',
    });
    // The upstream model stays listed under its own name, untouched.
    expect(payload.data).toContainEqual({
      id: 'claude-3-5-sonnet',
      object: 'model',
      owned_by: 'upstream-anthropic',
      provider: 'anthropic',
    });
  });

  it('still answers 200 {data:[]} when no upstream answers and no route exists', async () => {
    createProvider({
      name: 'upstream-anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://anthropic.test',
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new Error('connection refused');
      }),
    );
    const key = createApiKey('models', 'key-client');

    const response = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': key.key },
      }),
    );

    expect(response.status).toBe(200);
    await expect(readJson<{ object: string; data: unknown[] }>(response)).resolves.toEqual({
      object: 'list',
      data: [],
    });
  });

  it('lists a configured route even when every upstream is unreachable', async () => {
    const provider = createProvider({
      name: 'upstream-anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://anthropic.test',
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    makeRoute({ publicModelId: 'pool-primary', targets: [target(provider, 'claude-3')] });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new Error('connection refused');
      }),
    );
    const key = createApiKey('models', 'key-client');

    const response = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': key.key },
      }),
    );
    const payload = await readJson<{ data: ClientModelEntry[] }>(response);
    // The pool is local configuration, so it is advertised without the upstream.
    expect(payload.data.map((entry) => entry.id)).toContain('pool-primary');
  });

  it('applies the tier matrix and the catalog switch to a route like any other model', async () => {
    const provider = anthropicProvider();
    makeRoute({ publicModelId: 'pool-primary', targets: [target(provider, 'claude-3')] });
    stubUpstreamModels([]);
    setTierGrant('pool-primary', 'basic', false);

    const basicMember = createMemberUser('models-basic', { tier: 'basic' });
    const basicKey = createApiKeyForActor(
      'basic-key',
      { userId: basicMember.id, role: 'member' },
      'key-basic',
    );
    const premiumMember = createMemberUser('models-premium', { tier: 'premium' });
    const premiumKey = createApiKeyForActor(
      'premium-key',
      { userId: premiumMember.id, role: 'member' },
      'key-premium',
    );

    const denied = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': basicKey.key },
      }),
    );
    expect((await readJson<{ data: ClientModelEntry[] }>(denied)).data).toEqual([]);

    const allowed = await clientModelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': premiumKey.key },
      }),
    );
    expect((await readJson<{ data: ClientModelEntry[] }>(allowed)).data.map((e) => e.id)).toEqual([
      'pool-primary',
    ]);
  });
});

describe('GET /api/me/models: route entries', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function listModels(headers: Record<string, string>): Promise<Response> {
    return meModelsRoute.GET(jsonRequest(`${BASE}/api/me/models`, { method: 'GET', headers }));
  }

  it('reports the real display name, description and kind for a route', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      displayName: 'Primary Pool',
      description: 'two claude targets',
      targets: [target(provider, 'claude-3')],
    });
    const member = createMemberUser('models-route', { tier: 'basic' });

    const response = await listModels(sessionHeadersFor(member.id));
    expect(response.status).toBe(200);
    const payload = await readJson<{ data: MyModelEntry[] }>(response);
    const entry = payload.data.find((model) => model.modelId === 'pool-primary');
    expect(entry).toEqual({
      modelId: 'pool-primary',
      displayName: 'Primary Pool',
      provider: 'route',
      note: 'two claude targets',
      kind: 'route',
    });
  });

  it('keeps the four documented fields on a plain catalog entry', async () => {
    const { upsertModel } = await import('@/lib/model-catalog');
    upsertModel({ modelId: 'claude-3', provider: 'anthropic', note: 'plain upstream' });
    const member = createMemberUser('models-plain', { tier: 'basic' });

    const payload = await readJson<{ data: MyModelEntry[] }>(
      await listModels(sessionHeadersFor(member.id)),
    );
    const entry = payload.data.find((model) => model.modelId === 'claude-3');
    expect(entry).toEqual({
      modelId: 'claude-3',
      displayName: null,
      provider: 'anthropic',
      note: 'plain upstream',
    });
    expect(Object.keys(entry ?? {}).sort()).toEqual(['displayName', 'modelId', 'note', 'provider']);
  });

  it('hides a route the account tier may not use', async () => {
    const provider = anthropicProvider();
    makeRoute({ publicModelId: 'pool-primary', targets: [target(provider, 'claude-3')] });
    setTierGrant('pool-primary', 'basic', false);
    const member = createMemberUser('models-denied', { tier: 'basic' });

    const payload = await readJson<{ data: MyModelEntry[] }>(
      await listModels(sessionHeadersFor(member.id)),
    );
    expect(payload.data).toEqual([]);
  });

  it('requires a session', async () => {
    const response = await listModels({});
    expect(response.status).toBe(401);
  });
});
