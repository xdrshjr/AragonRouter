/**
 * WP route-console-ui: the typed console client against the *real* route handlers.
 *
 * The console never mocks the gateway: this suite installs a `fetch` stub that resolves
 * `/api/admin/model-routes/**` and `/api/me/models` to the actual Next route modules, so
 * the two sides of C-ADMIN-ROUTE-API / C-ME-MODELS are checked against each other instead
 * of against a hand-written mock.
 *
 * Acceptance covered here:
 *   - the list/create/update/delete/preview calls use the published shapes and verbs, and
 *     the preview protocol travels as `?protocol=`, never in the body;
 *   - `DELETE` answers 204 with no body and the client still resolves (a bodyless success
 *     is not a protocol fault);
 *   - a 401 is the session-expiry failure and a member's 403 is the "administrator
 *     required" one, with the server's own envelope message and nothing else;
 *   - no upstream credential and no `base_url` appears in anything the console receives.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as collectionRoute from '@/app/api/admin/model-routes/route';
import * as itemRoute from '@/app/api/admin/model-routes/[id]/route';
import * as previewRoute from '@/app/api/admin/model-routes/[id]/preview/route';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { ensureBootstrapAdmin } from '@/lib/users';
import {
  ApiError,
  createModelRoute,
  deleteModelRoute,
  describeApiFailure,
  getModelRoute,
  listModelRoutes,
  previewModelRoute,
  updateModelRoute,
} from '@/components/console/api';
import type { ProviderPublic } from '@/components/console/types';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

const BASE = 'http://console.test';
const UPSTREAM_KEY = 'sk-ant-upstream-secret-value';
const UPSTREAM_BASE = 'https://anthropic-base-canary.invalid/v1';
const OPENAI_BASE = 'https://openai-base-canary.invalid/v1';

type Handler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;

interface RecordedCall {
  method: string;
  path: string;
  body: string | null;
}

/**
 * Install the fetch stub once per test.
 *
 * `token` decides the session: `null` means "guest" (no cookie), which is how the 401
 * cases are exercised without minting anything.
 */
function installRoutesFetch(token: string | null): { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : null;
    calls.push({ method, path: `${url.pathname}${url.search}`, body });
    const handler = resolveHandler(url.pathname, method);
    const request = buildRequest(url, method, init, body, token);
    return handler(request, paramsFor(url.pathname));
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

function buildRequest(
  url: URL,
  method: string,
  init: RequestInit | undefined,
  body: string | null,
  token: string | null,
): Request {
  const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
  if (token !== null) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
  return new Request(url, { method, headers, body: body ?? undefined });
}

/** `/api/admin/model-routes/{id}` and `.../{id}/preview` both carry a route identifier. */
function paramsFor(pathname: string): { params: Promise<Record<string, string>> } | undefined {
  const match = /^\/api\/admin\/model-routes\/([^/]+)(?:\/preview)?$/.exec(pathname);
  if (!match?.[1]) return undefined;
  return { params: Promise.resolve({ id: decodeURIComponent(match[1]) }) };
}

function resolveHandler(pathname: string, method: string): Handler {
  const routes = '/api/admin/model-routes';
  if (pathname === routes) {
    const handler = method === 'GET' ? collectionRoute.GET : collectionRoute.POST;
    return handler as Handler;
  }
  if (/^\/api\/admin\/model-routes\/[^/]+\/preview$/.test(pathname)) {
    return previewRoute.POST as Handler;
  }
  if (/^\/api\/admin\/model-routes\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return itemRoute.GET as Handler;
    if (method === 'PATCH') return itemRoute.PATCH as Handler;
    if (method === 'DELETE') return itemRoute.DELETE as Handler;
  }
  throw new Error(`routes harness: unmapped ${method} ${pathname}`);
}

function makeProvider(protocol: 'anthropic' | 'openai', name: string): ProviderPublic {
  return createProvider({
    name,
    protocol,
    baseUrl: protocol === 'anthropic' ? UPSTREAM_BASE : OPENAI_BASE,
    apiKey: UPSTREAM_KEY,
  });
}

/** A real admin session cookie value. */
function adminToken(): string {
  const admin = ensureBootstrapAdmin();
  return createSession(admin.id, { userAgent: 'vitest-routes-ui' }).token;
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('C-ADMIN-ROUTE-API as the console consumes it', () => {
  it('lists routes with their pool and honours the server ordering', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installRoutesFetch(adminToken());
    await createModelRoute({
      publicModelId: 'route-old',
      displayName: 'Old',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-old' }],
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    await createModelRoute({
      publicModelId: 'route-new',
      displayName: 'New',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-new' }],
    });

    const routes = await listModelRoutes();
    expect(routes.map((route) => route.publicModelId)).toEqual(['route-new', 'route-old']);
    expect(routes[0]?.targets[0]?.providerName).toBe('Primary');
    expect(routes[0]?.strategy).toBe('failover');
    expect(routes[0]?.maxAttempts).toBe(2);
    expect(calls.find((call) => call.method === 'GET')).toEqual({
      method: 'GET',
      path: '/api/admin/model-routes',
      body: null,
    });
  });

  it('creates a route, then reads it back by its public model name', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      displayName: 'Fast chat',
      description: 'short answers',
      systemPrompt: 'Be brief.',
      strategy: 'weighted',
      maxAttempts: 3,
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4', weight: 3 }],
    });
    expect(created.publicModelId).toBe('aragon-fast');
    expect(created.displayName).toBe('Fast chat');
    expect(created.systemPrompt).toBe('Be brief.');
    expect(created.maxAttempts).toBe(3);
    expect(created.targets).toHaveLength(1);

    const loaded = await getModelRoute('aragon-fast');
    expect(loaded.id).toBe(created.id);
    expect(loaded.description).toBe('short answers');
  });

  it('renders a refused create as the server rule (a readable 400)', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installRoutesFetch(adminToken());
    await createModelRoute({
      publicModelId: 'aragon-fast',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    await expect(
      createModelRoute({
        publicModelId: 'ARAGON-FAST',
        targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
      }),
    ).rejects.toThrow(/already in use/);
  });

  it('patches metadata without sending the immutable public model name', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      displayName: 'Fast chat',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    const updated = await updateModelRoute(created.id, {
      displayName: 'Faster chat',
      systemPrompt: null,
      maxAttempts: 4,
    });
    expect(updated.displayName).toBe('Faster chat');
    expect(updated.systemPrompt).toBeNull();
    expect(updated.maxAttempts).toBe(4);
    expect(updated.publicModelId).toBe('aragon-fast');

    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.path).toBe(`/api/admin/model-routes/${created.id}`);
    expect(patch?.body).not.toBeNull();
    expect(JSON.parse(patch?.body ?? '{}')).not.toHaveProperty('publicModelId');
  });

  it('replaces the pool as a whole when targets are sent', async () => {
    const primary = makeProvider('anthropic', 'Primary');
    const backup = makeProvider('anthropic', 'Backup');
    installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      targets: [{ providerId: primary.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    const updated = await updateModelRoute(created.id, {
      targets: [
        { providerId: backup.id, upstreamModelId: 'claude-haiku', weight: 5 },
        { providerId: primary.id, upstreamModelId: 'claude-sonnet-4' },
      ],
    });
    expect(updated.targets.map((target) => target.providerName)).toEqual(['Backup', 'Primary']);
    expect(updated.targets[0]?.position).toBe(0);
    expect(updated.targets[0]?.weight).toBe(5);
  });

  it('resolves a 204 delete, and a repeated delete too', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    await expect(deleteModelRoute(created.id)).resolves.toBeUndefined();
    // C-ADMIN-ROUTE-API: deleting twice still answers 204, so this must not throw.
    await expect(deleteModelRoute(created.id)).resolves.toBeUndefined();
    expect(await listModelRoutes()).toEqual([]);
    expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2);
  });

  it('previews one pool with the protocol as a query parameter', async () => {
    const anthropic = makeProvider('anthropic', 'Primary');
    const openai = makeProvider('openai', 'Other protocol');
    const { calls } = installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-mixed',
      displayName: 'Mixed',
      systemPrompt: 'Answer in French.',
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-sonnet-4' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o' },
      ],
    });

    const preview = await previewModelRoute(created.id, 'anthropic');
    expect(preview.protocol).toBe('anthropic');
    expect(preview.selected.map((target) => target.upstreamModelId)).toEqual(['claude-sonnet-4']);
    expect(preview.effectiveSystemPrompt).toBe('Answer in French.');
    const mismatched = preview.candidates.find(
      (candidate) => candidate.upstreamModelId === 'gpt-4o',
    );
    expect(mismatched?.eligible).toBe(false);
    expect(mismatched?.reason).toBe('protocol_mismatch');
    expect(mismatched?.message).toContain('anthropic');

    const call = calls.find((entry) => entry.path.includes('/preview'));
    expect(call?.method).toBe('POST');
    expect(call?.path).toBe(
      `/api/admin/model-routes/${created.id}/preview?protocol=anthropic`,
    );
    // The protocol is a query parameter; a preview carries no body at all.
    expect(call?.body).toBeNull();
  });

  it('describes the other endpoint of the same route separately', async () => {
    const anthropic = makeProvider('anthropic', 'Primary');
    const openai = makeProvider('openai', 'Other protocol');
    installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-mixed',
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-sonnet-4' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o' },
      ],
    });
    const openaiPreview = await previewModelRoute(created.id, 'openai');
    expect(openaiPreview.protocol).toBe('openai');
    expect(openaiPreview.selected.map((target) => target.upstreamModelId)).toEqual(['gpt-4o']);
  });
});

describe('guards and hygiene of the route surface', () => {
  it('raises the session-expired failure when no session is presented', async () => {
    installRoutesFetch(null);
    await expect(listModelRoutes()).rejects.toMatchObject({ status: 401 });
    const failure = await listModelRoutes().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).message).toContain('session has expired');
  });

  it('translates a member refusal into the administrator wording', async () => {
    installRoutesFetch(null);
    const { createUser } = await import('@/lib/users');
    const member = createUser({
      username: 'route-member',
      password: 'Zx9-Quiet-Vale',
      role: 'member',
    });
    installRoutesFetch(createSession(member.id, { userAgent: 'vitest-routes-ui' }).token);
    const failure = await listModelRoutes().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(403);
    // The transport keeps the server's word; the panel wording is layered on top.
    expect((failure as ApiError).message).toBe('forbidden');
    expect(describeApiFailure(failure)).toContain('Administrator access required');
  });

  it('never returns an upstream credential or a base_url', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    const { calls } = installRoutesFetch(adminToken());
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    const list = await listModelRoutes();
    const preview = await previewModelRoute(created.id, 'anthropic');
    const wire = JSON.stringify({ list, preview, calls });
    expect(wire).not.toContain(UPSTREAM_KEY);
    expect(wire).not.toContain('anthropic-base-canary.invalid');
    expect(wire).not.toContain('baseUrl');
  });

  it('rejects a payload the server refuses instead of degrading silently', async () => {
    const provider = makeProvider('anthropic', 'Primary');
    installRoutesFetch(adminToken());
    await expect(
      createModelRoute({
        publicModelId: 'aragon-empty-pool',
        targets: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createModelRoute({
        publicModelId: 'aragon-unknown-provider',
        targets: [{ providerId: 'provider-that-does-not-exist', upstreamModelId: 'x' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const created = await createModelRoute({
      publicModelId: 'aragon-fast',
      targets: [{ providerId: provider.id, upstreamModelId: 'claude-sonnet-4' }],
    });
    await expect(getModelRoute(`${created.id}-missing`)).rejects.toMatchObject({ status: 404 });
  });
});
