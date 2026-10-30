/**
 * WP route-console-ui: C-ME-MODELS as the console consumes it.
 *
 * Acceptance covered here:
 *   - `GET /api/me/models` marks a route-backed catalog row with `kind: 'route'` and
 *     carries the route's own `displayName` and `description` (never `null` for a route),
 *     while a plain catalog entry stays `kind: 'upstream'`;
 *   - the typed client normalises both, and an older server that omits `kind` is read as
 *     `upstream` unless the row says `provider: 'route'`;
 *   - the route entries obey the tier matrix exactly like any other model, so the member
 *     list cannot advertise a model the relay would answer 403 for;
 *   - nothing on this surface leaks an upstream credential or a `base_url`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as meModelsRoute from '@/app/api/me/models/route';
import { setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createRoute, deleteRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import { getMyModels } from '@/components/console/api';
import type { MyModelPublic } from '@/components/console/types';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

const BASE = 'http://console.test';
const UPSTREAM_KEY = 'sk-ant-upstream-secret-value';
const UPSTREAM_BASE = 'https://anthropic-base-canary.invalid/v1';

/** Install a fetch stub that resolves `/api/me/models` to the real handler. */
function installMeModelsFetch(token: string): { calls: string[] } {
  const calls: string[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE);
    calls.push(`${(init?.method ?? 'GET').toUpperCase()} ${url.pathname}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
    return meModelsRoute.GET(new Request(url, { method: 'GET', headers }));
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

function createMember(tier: 'basic' | 'standard' | 'premium' = 'standard'): string {
  ensureBootstrapAdmin();
  const member = createUser({
    username: 'route-reader',
    password: 'Zx9-Quiet-Vale',
    role: 'member',
    tier,
  });
  return createSession(member.id, { userAgent: 'vitest-me-models' }).token;
}

function routeFixture(): void {
  const provider = createProvider({
    name: 'Primary',
    protocol: 'anthropic',
    baseUrl: UPSTREAM_BASE,
    apiKey: UPSTREAM_KEY,
  });
  createRoute({
    publicModelId: 'route-alpha',
    displayName: 'Alpha route',
    description: 'Served by two upstreams',
    targets: [
      { providerId: provider.id, upstreamModelId: 'claude-sonnet-4' },
      { providerId: provider.id, upstreamModelId: 'claude-haiku' },
    ],
  });
  upsertModel({ modelId: 'gpt-4o', provider: 'openai', note: null });
}

function find(models: readonly MyModelPublic[], modelId: string): MyModelPublic {
  const found = models.find((model) => model.modelId === modelId);
  if (!found) throw new Error(`expected ${modelId} in the model list`);
  return found;
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the member model list marks routes', () => {
  it('returns a route row with the route display name and kind route', async () => {
    routeFixture();
    installMeModelsFetch(createMember('standard'));
    const models = await getMyModels();

    expect(find(models, 'route-alpha')).toEqual({
      modelId: 'route-alpha',
      displayName: 'Alpha route',
      provider: 'route',
      note: 'Served by two upstreams',
      kind: 'route',
    });
    // A plain catalog entry states no kind at all: `upstream` is what an absent field means,
    // so the four fields every pre-routing consumer reads stay exactly as they were.
    expect(find(models, 'gpt-4o')).toEqual({
      modelId: 'gpt-4o',
      displayName: null,
      provider: 'openai',
      note: null,
    });
    expect(find(models, 'gpt-4o').kind).toBeUndefined();
  });

  it('sorts the list by model id, so the panel renders it as it arrives', async () => {
    routeFixture();
    installMeModelsFetch(createMember('standard'));
    const models = await getMyModels();
    expect(models.map((model) => model.modelId)).toEqual(['gpt-4o', 'route-alpha']);
  });

  it('keeps the tier matrix authoritative for a route', async () => {
    routeFixture();
    installMeModelsFetch(createMember('standard'));
    expect((await getMyModels()).map((model) => model.modelId)).toContain('route-alpha');

    // Close the standard tier for the route's public model name.
    setTierGrant('route-alpha', 'standard', false);
    const afterGrant = await getMyModels();
    expect(afterGrant.map((model) => model.modelId)).not.toContain('route-alpha');
    // The catalog entry itself is untouched: only the grant cell moved.
    expect(afterGrant.map((model) => model.modelId)).toContain('gpt-4o');
  });

  it('hides a deleted route while keeping the other entries', async () => {
    routeFixture();
    installMeModelsFetch(createMember('standard'));
    deleteRoute('route-alpha');
    const models = await getMyModels();
    // The catalog row is disabled (never deleted), so it leaves the member view.
    expect(models.map((model) => model.modelId)).toEqual(['gpt-4o']);
  });

  it('never returns an upstream credential or a base_url', async () => {
    routeFixture();
    const { calls } = installMeModelsFetch(createMember('standard'));
    const models = await getMyModels();
    const wire = JSON.stringify({ models, calls });
    expect(wire).not.toContain(UPSTREAM_KEY);
    expect(wire).not.toContain('anthropic-base-canary.invalid');
    // And the only endpoint it touched is the self-service one.
    expect(calls).toEqual(['GET /api/me/models']);
  });
});

describe('the typed client normalises the additive kind field', () => {
  /** Drive `getMyModels` against a hand-written answer, to pin the normalisation. */
  function stubPayload(data: unknown): void {
    vi.stubGlobal(
      'fetch',
      (async () =>
        new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
    );
  }

  it('keeps an explicit route kind and trims blank metadata to null', async () => {
    stubPayload([
      { modelId: 'route-a', displayName: '  ', provider: 'route', note: ' ', kind: 'route' },
    ]);
    const [model] = await getMyModels();
    expect(model).toEqual({
      modelId: 'route-a',
      displayName: null,
      provider: 'route',
      note: null,
      kind: 'route',
    });
  });

  it('reads an absent kind as a plain upstream entry', async () => {
    stubPayload([{ modelId: 'claude-3', displayName: null, provider: null, note: null }]);
    const [model] = await getMyModels();
    expect(model?.kind).toBeUndefined();
    // The published keys of a plain row are unchanged: no third state was invented.
    expect(Object.keys(model ?? {}).sort()).toEqual([
      'displayName',
      'modelId',
      'note',
      'provider',
    ]);
  });

  it('falls back to the provider label when the server sends an unknown kind', async () => {
    stubPayload([{ modelId: 'x', provider: 'route', kind: 'something-new' }]);
    const [model] = await getMyModels();
    expect(model?.kind).toBe('route');
    stubPayload([{ modelId: 'y', provider: 'anthropic', kind: 'something-new' }]);
    const [other] = await getMyModels();
    expect(other?.kind).toBeUndefined();
  });

  it('keeps an explicit upstream kind out of the object', async () => {
    stubPayload([{ modelId: 'z', provider: 'anthropic', kind: 'upstream' }]);
    const [model] = await getMyModels();
    expect(Object.keys(model ?? {})).not.toContain('kind');
  });

  it('still refuses a row that has no usable model id', async () => {
    stubPayload([{ displayName: 'nameless' }]);
    await expect(getMyModels()).rejects.toMatchObject({ kind: 'protocol' });
  });
});
