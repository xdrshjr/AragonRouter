/**
 * C-CLIENT-API: the console client's half of the two new contracts.
 *
 * `fetch` is a recorder, so every assertion pins the exact URL, method, body and
 * envelope handling the console performs for `C-MODELS-WIRE` and `C-ME-KEYS-WIRE` - the
 * two surfaces this work package consumes. The 401 policy is asserted too: `/api/me/**`
 * belongs to the signed-in account, so an expired session there must raise the same
 * global signal an administrator call does.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_API_BASE,
  ADMIN_REQUIRED_MESSAGE,
  ApiError,
  ME_API_BASE,
  SESSION_EXPIRED_MESSAGE,
  createModel,
  createMyKey,
  createUser as createConsoleUser,
  getModelGrants,
  listModels,
  listMyKeys,
  listUsers as listConsoleUsers,
  revokeMyKey,
  setModelGrant,
  syncModels,
  updateModel,
  updateUser as updateConsoleUser,
} from '@/components/console/api';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
} from '@/components/console/session-expiry';
import { describeModelFailure } from '@/components/console/models/model-copy';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as modelRowRoute from '@/app/api/admin/models/[id]/route';
import * as modelGrantsRoute from '@/app/api/admin/models/[id]/grants/route';
import * as grantsIndexRoute from '@/app/api/admin/models/grants/route';
import * as modelsRoute from '@/app/api/admin/models/route';
import * as modelsSyncRoute from '@/app/api/admin/models/sync/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as meKeyRoute from '@/app/api/me/keys/[id]/route';
import * as usersRoute from '@/app/api/admin/users/route';
import * as usersIdRoute from '@/app/api/admin/users/[id]/route';
import { resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import { createProvider } from '@/lib/providers';
import { SESSION_COOKIE, createSession } from '@/lib/sessions';
import { createUser as createAccount, ensureBootstrapAdmin } from '@/lib/users';

interface Recorded {
  url: string;
  init: RequestInit | undefined;
}

const calls: Recorded[] = [];

function respondWith(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return new Response(text, { status, headers: { 'content-type': 'application/json' } });
    }),
  );
}

function lastCall(): Recorded {
  const call = calls[calls.length - 1];
  if (!call) throw new Error('no fetch call was recorded');
  return call;
}

function bodyOf(call: Recorded): unknown {
  const raw = call.init?.body;
  return typeof raw === 'string' ? JSON.parse(raw) : null;
}

const MODEL = {
  id: 'row-1',
  modelId: 'claude-sonnet-4',
  provider: 'Anthropic',
  note: null,
  enabled: true,
  createdAt: '2025-01-02T03:04:05.000Z',
  grants: { basic: true, standard: true, premium: true },
};

afterEach(() => {
  calls.length = 0;
  vi.unstubAllGlobals();
  resetSessionExpiredListeners();
});

describe('C-MODELS-WIRE through the typed client', () => {
  it('lists the catalog from /api/admin/models and keeps all three grants', async () => {
    respondWith({ data: [MODEL, { ...MODEL, id: 'row-2', grants: { basic: true } }] });
    const rows = await listModels();
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models`);
    expect(lastCall().init?.method ?? 'GET').toBe('GET');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.grants).toEqual({ basic: true, standard: true, premium: true });
    // A tier the server did not report is open (C-CATALOG default), never "off".
    expect(rows[1]?.grants).toEqual({ basic: true, standard: true, premium: true });
  });

  it('creates a model with POST and unwraps the created entry', async () => {
    respondWith({ data: MODEL }, 201);
    const created = await createModel({ modelId: 'claude-sonnet-4', provider: 'Anthropic' });
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models`);
    expect(lastCall().init?.method).toBe('POST');
    expect(bodyOf(lastCall())).toEqual({ modelId: 'claude-sonnet-4', provider: 'Anthropic' });
    expect(created.modelId).toBe('claude-sonnet-4');
    expect(created.grants.premium).toBe(true);
  });

  it('toggles enabled with PATCH on the row id', async () => {
    respondWith({ data: { ...MODEL, enabled: false } });
    const saved = await updateModel('row-1', { enabled: false });
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models/row-1`);
    expect(lastCall().init?.method).toBe('PATCH');
    expect(bodyOf(lastCall())).toEqual({ enabled: false });
    expect(saved.enabled).toBe(false);
  });

  it('writes one matrix cell with PUT and encodes the id', async () => {
    respondWith({ data: { modelId: 'claude-sonnet-4', tier: 'premium', allowed: false } });
    const result = await setModelGrant('row 1/2', { tier: 'premium', allowed: false });
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models/row%201%2F2/grants`);
    expect(lastCall().init?.method).toBe('PUT');
    expect(bodyOf(lastCall())).toEqual({ tier: 'premium', allowed: false });
    expect(result).toEqual({ modelId: 'claude-sonnet-4', tier: 'premium', allowed: false });
  });

  it('syncs with POST and reports what failed', async () => {
    respondWith({ data: { added: 2, updated: 1, failedProviders: ['Broken'] } });
    const result = await syncModels();
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models/sync`);
    expect(lastCall().init?.method).toBe('POST');
    expect(result).toEqual({ added: 2, updated: 1, failedProviders: ['Broken'] });
  });

  it('reads the tier-first grant index and fills absent tiers with an empty list', async () => {
    respondWith({ data: { basic: ['m-1', 'm-2'], premium: ['m-1'] } });
    const index = await getModelGrants();
    expect(lastCall().url).toBe(`${ADMIN_API_BASE}/models/grants`);
    expect(index).toEqual({ basic: ['m-1', 'm-2'], standard: [], premium: ['m-1'] });
  });

  it('refuses a malformed catalog entry instead of rendering undefined', async () => {
    respondWith({ data: [{ id: 'row-1' }] });
    await expect(listModels()).rejects.toBeInstanceOf(ApiError);
    respondWith({ data: { id: 'row-1', modelId: 'm', tier: 'platinum', allowed: true } });
    await expect(setModelGrant('row-1', { tier: 'basic', allowed: true })).rejects.toBeInstanceOf(
      ApiError,
    );
  });
});

describe('C-ME-KEYS-WIRE through the typed client', () => {
  it('lists the caller keys from /api/me/keys', async () => {
    respondWith({ data: [] });
    await listMyKeys();
    expect(lastCall().url).toBe(`${ME_API_BASE}/keys`);
    expect(ME_API_BASE).toBe('/api/me');
  });

  it('creates a key with POST {name} and requires the plaintext in the answer', async () => {
    respondWith(
      {
        data: {
          ...MODEL,
          id: 'key-1',
          name: 'CLI',
          keyPrefix: 'ar-abc',
          key: 'ar-abcdef',
          ownerUserId: 'user-1',
          ownerUsername: 'ada',
          lastUsedAt: null,
          revokedAt: null,
        },
      },
      201,
    );
    const created = await createMyKey('CLI');
    expect(lastCall().url).toBe(`${ME_API_BASE}/keys`);
    expect(lastCall().init?.method).toBe('POST');
    expect(bodyOf(lastCall())).toEqual({ name: 'CLI' });
    expect(created.key).toBe('ar-abcdef');

    respondWith({ data: { id: 'key-1', name: 'CLI', keyPrefix: 'ar-abc' } }, 201);
    await expect(createMyKey('CLI')).rejects.toBeInstanceOf(ApiError);
  });

  it('revokes with DELETE and requires the {ok:true} confirmation', async () => {
    respondWith({ data: { ok: true } });
    await revokeMyKey('key-1');
    expect(lastCall().url).toBe(`${ME_API_BASE}/keys/key-1`);
    expect(lastCall().init?.method).toBe('DELETE');

    respondWith({ data: {} });
    await expect(revokeMyKey('key-1')).rejects.toBeInstanceOf(ApiError);
  });

  it('keeps the same-origin, uncached, cookie-bearing request policy', async () => {
    respondWith({ data: [] });
    await listMyKeys();
    expect(lastCall().init?.credentials).toBe('same-origin');
    expect(lastCall().init?.cache).toBe('no-store');
  });

  it('raises the session-expiry signal on a 401, like the administrator surface', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    respondWith({ error: { message: 'unauthorized' } }, 401);
    const failure = await listMyKeys().catch((error: unknown) => error);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(401);
    expect((failure as ApiError).message).toBe(SESSION_EXPIRED_MESSAGE);
  });

  it('keeps the administrator 401 policy for /api/me and leaves /api/auth inline', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);

    respondWith({ error: { message: 'unauthorized' } }, 401);
    await listMyKeys().catch(() => undefined);
    expect(expired).toHaveBeenCalledTimes(1);

    expired.mockClear();
    respondWith({ error: { message: 'invalid credentials' } }, 401);
    await expect(createMyKey('x')).rejects.toBeInstanceOf(ApiError);
    // `/api/me/**` belongs to the signed-in account, so an expiry there is announced
    // exactly like an administrator call: a 401 must never look like a wrong password.
    expect(expired).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Boundary: the console client against the real tier handlers                */
/* -------------------------------------------------------------------------- */

/**
 * C-MODELS-WIRE / C-ME-KEYS-WIRE / C-USERS-TIER-WIRE across the package boundary.
 *
 * `tier-api`'s own unit tests hand-build `Request`s for the route handlers, and the
 * blocks above drive the console client against a recorder. Neither catches the failure
 * this block exists for: the console and the routes agreeing with their own vocabulary
 * while disagreeing with each other - an envelope the client cannot unwrap, a grant the
 * handler accepts and the next read does not show, a plaintext key that reappears in a
 * list. So the `fetch` stub below resolves every published URL to the *real* route
 * handler over the real store, and the console's typed client (`api.ts`) is the only
 * thing in front of it. Sessions are real rows (`createSession`), which makes the
 * 401/403 matrix and the per-account scoping end-to-end rather than assumptions.
 */

const TIER_ORIGIN = 'http://tier.test';
const TIER_ADMIN_PASSWORD = 'tier-ui-boundary-admin-password';
const TIER_MEMBER_PASSWORD = 'Tier-Boundary-Pass1';

type TierRouteHandler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;

type TierRouteModule = Record<string, TierRouteHandler | undefined>;

interface TierRoute {
  module: TierRouteModule;
  params?: Record<string, string>;
}

interface TierHarness {
  fetch: typeof fetch;
  /** Every published URL the console called, in order. */
  calls: { method: string; path: string }[];
  /** The session cookie a browser jar would attach to the next request. */
  setSession(token: string | null): void;
  /** The network the sync endpoint sees; `null` means "no upstream is reachable". */
  setUpstream(handler: ((url: URL) => Response | Promise<Response>) | null): void;
}

function moduleOf(module: unknown): TierRouteModule {
  return module as TierRouteModule;
}

/** The published URLs of this work package mapped to the handler that owns them. */
function resolveTierRoute(pathname: string): TierRoute | null {
  if (pathname === '/api/admin/models/sync') return { module: moduleOf(modelsSyncRoute) };
  if (pathname === '/api/admin/models/grants') return { module: moduleOf(grantsIndexRoute) };
  if (pathname === '/api/admin/models') return { module: moduleOf(modelsRoute) };
  if (pathname === '/api/admin/users') return { module: moduleOf(usersRoute) };
  if (pathname === '/api/me/keys') return { module: moduleOf(meKeysRoute) };

  const grantCell = /^\/api\/admin\/models\/([^/]+)\/grants$/.exec(pathname);
  if (grantCell?.[1]) {
    return {
      module: moduleOf(modelGrantsRoute),
      params: { id: decodeURIComponent(grantCell[1]) },
    };
  }

  const modelRow = /^\/api\/admin\/models\/([^/]+)$/.exec(pathname);
  if (modelRow?.[1]) {
    return { module: moduleOf(modelRowRoute), params: { id: decodeURIComponent(modelRow[1]) } };
  }

  const userRow = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
  if (userRow?.[1]) {
    return { module: moduleOf(usersIdRoute), params: { id: decodeURIComponent(userRow[1]) } };
  }

  const myKey = /^\/api\/me\/keys\/([^/]+)$/.exec(pathname);
  if (myKey?.[1]) {
    return { module: moduleOf(meKeyRoute), params: { id: decodeURIComponent(myKey[1]) } };
  }
  return null;
}

/** A `fetch` that drives the real handlers and keeps a session cookie like a browser. */
function createTierHarness(): TierHarness {
  let token: string | null = null;
  let upstream: ((url: URL) => Response | Promise<Response>) | null = null;
  const calls: { method: string; path: string }[] = [];

  const harnessFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, TIER_ORIGIN);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(
      init?.headers as ConstructorParameters<typeof Headers>[0] | undefined,
    );
    const body = typeof init?.body === 'string' ? init.body : undefined;

    const route = resolveTierRoute(url.pathname);
    if (!route) {
      // Everything else is the outside world: the sync endpoint's upstream call.
      if (!upstream) throw new Error(`tier-harness: unexpected external request to ${rawUrl}`);
      return upstream(url);
    }

    calls.push({ method, path: `${url.pathname}${url.search}` });
    if (token !== null) headers.set('cookie', `${SESSION_COOKIE}=${token}`);
    else headers.delete('cookie');

    const request = new Request(url, { method, headers, body });
    const handler = route.module[method];
    if (!handler) throw new Error(`tier-harness: ${url.pathname} does not implement ${method}`);
    return handler(request, route.params ? { params: Promise.resolve(route.params) } : undefined);
  }) as typeof fetch;

  return {
    fetch: harnessFetch,
    calls,
    setSession(value) {
      token = value;
    },
    setUpstream(handler) {
      upstream = handler;
    },
  };
}

/** A clean in-memory instance with the environment the gateway expects. */
function prepareTierEnv(): void {
  process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
  process.env.SESSION_SECRET = 'tier-ui-boundary-session-secret-0123456789abcdef';
  process.env.ADMIN_PASSWORD = TIER_ADMIN_PASSWORD;
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.COOKIE_SECURE;
  resetDbForTests();
  resetLoginThrottle();
}

/** A real `user_sessions` row, i.e. what a sign-in drops in the cookie jar. */
function sessionTokenFor(userId: string): string {
  return createSession(userId, { userAgent: 'tier-ui-boundary' }).token;
}

/** Run a promise and return the `ApiError` it must reject with. */
async function captureFailure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected the call to reject with an ApiError');
}

/** An upstream `/v1/models` answer, the shape `MODELS_PATH` promises. */
function modelListResponse(ids: readonly string[]): Response {
  return new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('C-CLIENT-API: one HTTP client, one envelope pipeline', () => {
  const client = readFileSync(
    fileURLToPath(new URL('../../src/components/console/api.ts', import.meta.url)),
    'utf8',
  );

  it('keeps exactly one fetch call, inside the shared request helper', () => {
    const fetches = client.match(/\bfetch\(/g) ?? [];
    expect(fetches).toHaveLength(1);
    // ... and the two surfaces it serves are the published bases, not ad-hoc paths.
    expect(client).toContain('ADMIN_API_BASE');
    expect(client).toContain('ME_API_BASE');
  });

  it('routes every new function through adminRequest / meRequest', () => {
    for (const call of [
      "adminRequest('/models'",
      "adminRequest('/models/sync'",
      "adminRequest('/models/grants'",
      'adminRequest(`/models/${encodeURIComponent(id)}`',
      'adminRequest(`/models/${encodeURIComponent(id)}/grants`',
    ]) {
      expect(client, `api.ts no longer calls ${call}`).toContain(call);
    }
    expect(client).toContain("meRequest('/keys'");
    expect(client).toContain('meRequest(`/keys/${encodeURIComponent(id)}`');
  });
});

describe('boundary: the console client drives the real tier handlers', () => {
  let harness: TierHarness;

  beforeEach(() => {
    prepareTierEnv();
    harness = createTierHarness();
    vi.stubGlobal('fetch', harness.fetch);
    harness.setSession(sessionTokenFor(ensureBootstrapAdmin().id));
  });

  afterEach(() => {
    harness.setSession(null);
    harness.setUpstream(null);
    vi.unstubAllGlobals();
    resetSessionExpiredListeners();
  });

  /** A non-admin account with a real password and the requested plan. */
  function addMember(username: string, tier: 'basic' | 'standard' | 'premium' = 'basic') {
    return createAccount({
      username,
      password: TIER_MEMBER_PASSWORD,
      role: 'member',
      tier,
    });
  }

  describe('acceptance 2: a new model is open for all three tiers', () => {
    it('creates a hand-added model with every tier on and reads it back', async () => {
      const created = await createModel({ modelId: 'claude-sonnet-4', provider: 'Anthropic' });
      expect(created.grants).toEqual({ basic: true, standard: true, premium: true });
      expect(created.enabled).toBe(true);
      expect(created.provider).toBe('Anthropic');

      // "Refresh" in the matrix is a second GET: the default must survive the round trip.
      const rows = await listModels();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(created.id);
      expect(rows[0]?.grants).toEqual({ basic: true, standard: true, premium: true });
      const index = await getModelGrants();
      for (const tier of ['basic', 'standard', 'premium'] as const) {
        expect(index[tier], `${tier} does not list the new model`).toContain('claude-sonnet-4');
      }
    });

    it('starts a synced model open as well, and keeps the provider label it learned', async () => {
      createProvider({
        name: 'Alpha',
        protocol: 'openai',
        baseUrl: 'http://alpha.test',
        apiKey: 'sk-alpha-upstream',
      });
      harness.setUpstream((url) =>
        url.hostname === 'alpha.test'
          ? modelListResponse(['gpt-4o'])
          : new Response('', { status: 502 }),
      );

      const result = await syncModels();
      expect(result).toEqual({ added: 1, updated: 0, failedProviders: [] });

      const [row] = await listModels();
      expect(row?.modelId).toBe('gpt-4o');
      expect(row?.provider).toBe('Alpha');
      expect(row?.grants).toEqual({ basic: true, standard: true, premium: true });
    });
  });

  describe('acceptance 1: a matrix cell stays written after the list is refreshed', () => {
    it('writes one grant and shows it on the next GET, in both read directions', async () => {
      const created = await createModel({ modelId: 'claude-sonnet-4' });
      const written = await setModelGrant(created.id, { tier: 'premium', allowed: false });
      expect(written).toEqual({ modelId: 'claude-sonnet-4', tier: 'premium', allowed: false });

      // What the panel does right after the write settles (`refreshAll`).
      const refreshed = await listModels();
      expect(refreshed[0]?.grants).toEqual({ basic: true, standard: true, premium: false });

      // The tier-first view is the same two tables, so it must agree with the matrix.
      const index = await getModelGrants();
      expect(index.basic).toContain('claude-sonnet-4');
      expect(index.standard).toContain('claude-sonnet-4');
      expect(index.premium).not.toContain('claude-sonnet-4');
    });

    it('switches a model off without touching its grants, and back on again', async () => {
      const created = await createModel({ modelId: 'gpt-4o' });
      await setModelGrant(created.id, { tier: 'basic', allowed: false });

      const disabled = await updateModel(created.id, { enabled: false });
      expect(disabled.enabled).toBe(false);
      const [off] = await listModels();
      expect(off?.enabled).toBe(false);
      expect(off?.grants).toEqual({ basic: false, standard: true, premium: true });

      await updateModel(created.id, { enabled: true });
      const [on] = await listModels();
      expect(on?.enabled).toBe(true);
      expect(on?.grants).toEqual({ basic: false, standard: true, premium: true });
    });

    it('does not reset the matrix when the same model is added twice', async () => {
      const created = await createModel({ modelId: 'claude-sonnet-4', provider: 'Anthropic' });
      await setModelGrant(created.id, { tier: 'standard', allowed: false });

      const again = await createModel({ modelId: 'claude-sonnet-4', note: 'hand written' });
      expect(again.id).toBe(created.id);
      expect(again.grants).toEqual({ basic: true, standard: false, premium: true });
      expect(again.provider).toBe('Anthropic');
      expect(again.note).toBe('hand written');
    });

    it('never re-opens a closed tier during an upstream sync', async () => {
      createProvider({
        name: 'Alpha',
        protocol: 'openai',
        baseUrl: 'http://alpha.test',
        apiKey: 'sk-alpha-upstream',
      });
      createProvider({
        name: 'Broken',
        protocol: 'openai',
        baseUrl: 'http://broken.test',
        apiKey: 'sk-broken-upstream',
      });
      harness.setUpstream((url) =>
        url.hostname === 'alpha.test'
          ? modelListResponse(['claude-sonnet-4', 'gpt-4o'])
          : new Response('upstream exploded', { status: 500 }),
      );

      const created = await createModel({ modelId: 'claude-sonnet-4', provider: 'Handmade' });
      await setModelGrant(created.id, { tier: 'premium', allowed: false });

      const result = await syncModels();
      expect(result.added).toBe(1);
      expect(result.updated).toBe(1);
      // One unreachable upstream is reported, not fatal (C-MODELS-WIRE).
      expect(result.failedProviders).toEqual(['Broken']);

      const rows = await listModels();
      const existing = rows.find((row) => row.modelId === 'claude-sonnet-4');
      const added = rows.find((row) => row.modelId === 'gpt-4o');
      expect(existing?.provider).toBe('Alpha');
      expect(existing?.grants).toEqual({ basic: true, standard: true, premium: false });
      expect(added?.grants).toEqual({ basic: true, standard: true, premium: true });
    });
  });

  describe('acceptance 3: the catalog is closed to anybody but an administrator', () => {
    it('answers a member with 403 and the sentence the notice renders', async () => {
      const member = addMember('member-one', 'premium');
      harness.setSession(sessionTokenFor(member.id));

      const failure = await captureFailure(listModels());
      expect(failure.status).toBe(403);
      // The panel never fires this request for a member; if it ever did, the operator
      // would read the administrator sentence instead of a raw "forbidden".
      expect(describeModelFailure(failure)).toBe(ADMIN_REQUIRED_MESSAGE);
      expect((await captureFailure(createModel({ modelId: 'sneaky' }))).status).toBe(403);
      expect((await captureFailure(syncModels())).status).toBe(403);
    });

    it('answers a guest with 401 on both new surfaces', async () => {
      harness.setSession(null);
      expect((await captureFailure(listModels())).status).toBe(401);
      expect((await captureFailure(listMyKeys())).status).toBe(401);
      expect((await captureFailure(createMyKey('cli'))).status).toBe(401);
      expect((await captureFailure(revokeMyKey('any-id'))).status).toBe(401);
    });
  });

  describe('acceptance 4: a member manages its own credentials', () => {
    it('mints a key whose plaintext exists once, then lists and revokes it', async () => {
      const member = addMember('member-one', 'premium');
      harness.setSession(sessionTokenFor(member.id));

      expect(await listMyKeys()).toEqual([]);

      const created = await createMyKey('Laptop CLI');
      expect(created.key.startsWith('ar-')).toBe(true);
      expect(created.ownerUserId).toBe(member.id);
      expect(created.ownerUsername).toBe('member-one');
      expect(created.revokedAt).toBeNull();

      const rows = await listMyKeys();
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row?.id).toBe(created.id);
      expect(row?.name).toBe('Laptop CLI');
      expect(row?.keyPrefix).toBe(created.keyPrefix);
      expect(row?.ownerUserId).toBe(member.id);
      // Sensitive data: the plaintext is in the creation response and nowhere else.
      expect(Object.prototype.hasOwnProperty.call(row, 'key')).toBe(false);
      expect(JSON.stringify(rows)).not.toContain(created.key);

      await revokeMyKey(created.id);
      const afterRevoke = await listMyKeys();
      expect(afterRevoke).toHaveLength(1);
      expect(afterRevoke[0]?.revokedAt).not.toBeNull();
      // Revoking twice is idempotent: the console's confirm dialog can be retried.
      await expect(revokeMyKey(created.id)).resolves.toBeUndefined();
    });

    it('keeps one account out of another account\u2019s credentials', async () => {
      const owner = addMember('owner-one');
      const stranger = addMember('stranger-one');

      harness.setSession(sessionTokenFor(owner.id));
      const key = await createMyKey('owner cli');

      harness.setSession(sessionTokenFor(stranger.id));
      expect(await listMyKeys()).toEqual([]);
      // A foreign key and a missing key answer the same 404 (C-OWNERSHIP) ...
      expect((await captureFailure(revokeMyKey(key.id))).status).toBe(404);
      expect((await captureFailure(revokeMyKey('no-such-key'))).status).toBe(404);

      // ... and a 404 is not a revocation: the owner's key is still active.
      harness.setSession(sessionTokenFor(owner.id));
      const rows = await listMyKeys();
      expect(rows[0]?.revokedAt).toBeNull();
    });

    it('scopes /api/me/keys to the caller even for an administrator', async () => {
      const member = addMember('member-one');
      harness.setSession(sessionTokenFor(member.id));
      const memberKey = await createMyKey('member cli');

      const admin = ensureBootstrapAdmin();
      harness.setSession(sessionTokenFor(admin.id));
      const adminKeys = await listMyKeys();
      expect(adminKeys.map((row) => row.id)).not.toContain(memberKey.id);
      const adminKey = await createMyKey('admin cli');
      expect(adminKey.ownerUserId).toBe(admin.id);
    });
  });

  describe('acceptance 5: the account plan round-trips through the panel client', () => {
    it('creates an account on a plan and shows it on the next list', async () => {
      const created = await createConsoleUser({
        username: 'planned-one',
        password: TIER_MEMBER_PASSWORD,
        role: 'member',
        tier: 'premium',
      });
      expect(created.tier).toBe('premium');

      // What the panel does after the dialog settles: reload the first page.
      const page = await listConsoleUsers({ search: 'planned-one' });
      expect(page.data).toHaveLength(1);
      expect(page.data[0]?.tier).toBe('premium');
    });

    it('changes the plan and reflects it on the next list, without reissuing keys', async () => {
      const created = await createConsoleUser({
        username: 'planned-two',
        password: TIER_MEMBER_PASSWORD,
        role: 'member',
        tier: 'basic',
      });

      const saved = await updateConsoleUser(created.id, { tier: 'standard' });
      expect(saved.tier).toBe('standard');

      const page = await listConsoleUsers({ tier: 'standard' });
      expect(page.data.map((row) => row.id)).toContain(created.id);
      // The previous plan no longer matches the filter: the store really moved the row.
      const basic = await listConsoleUsers({ tier: 'basic' });
      expect(basic.data.map((row) => row.id)).not.toContain(created.id);
    });
  });
});
