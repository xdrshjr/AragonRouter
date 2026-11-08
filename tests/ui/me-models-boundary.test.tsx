/**
 * WP route-console-ui: acceptance 5 across the module boundary.
 *
 * The marker page (`/console/models`) is a member surface now: `ModelsPanel` hands a
 * signed-in non-administrator to `MeModelsPanel`, which reads `GET /api/me/models` and
 * nothing else. Two things can only be checked by crossing modules, and this file does
 * both:
 *
 *   - the *page* really is the member surface inside the real shell (not the
 *     administrator matrix, not the "administrator access required" mask), and a first
 *     paint issues no request at all;
 *   - the payload the gateway produces for a member - a route-backed row included -
 *     renders as the console promises: `displayName` first, the route marker, the
 *     caller's own plan, and no control of any kind.
 *
 * It also pins the visibility rule from the console's side: `/api/me/models` answers
 * with `modelsForTier(tier)`, so moving one grant cell is visible in the rendered list
 * without the page ever reading the administrator surface.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as meModelsRoute from '@/app/api/me/models/route';
import * as modelRoutesRoute from '@/app/api/admin/model-routes/route';
import { ADMIN_REQUIRED_TITLE_KEY } from '@/components/auth/messages';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthGuard } from '@/components/console/AuthGuard';
import { ModelsPanel } from '@/components/console/ModelsPanel';
import { MeModelsView } from '@/components/console/me/MeModelsPanel';
import { listModelRoutes, getMyModels } from '@/components/console/api';
import { createRoute } from '@/lib/model-routes';
import { setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import { createSession } from '@/lib/sessions';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import type { MyModelPublic, UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';
import { en } from './support/i18n';

/** The page under test is `/console/models`; `next/navigation` is mocked like the shell. */
const route = vi.hoisted(() => ({ pathname: '/console/models' as string | null }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

const BASE = 'http://console.test';
const UPSTREAM_KEY = 'sk-ant-upstream-secret-value';
const UPSTREAM_BASE = 'https://anthropic-base-canary.invalid/v1';

function account(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 'user-member',
    username: 'member-one',
    displayName: 'Member One',
    role: 'member',
    status: 'active',
    tier: 'standard',
    createdAt: '2025-01-02T03:04:05.000Z',
    updatedAt: '2025-01-02T03:04:05.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

const MEMBER = account();
const ADMIN = account({ id: 'user-admin', username: 'admin', role: 'admin', tier: 'premium' });

function renderShell(state: Partial<AuthSnapshot>, child: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>
        <AuthGuard>{child}</AuthGuard>
      </AuthProvider>
    </ToastProvider>,
  );
}

/** Resolve console requests to the real handlers: `/api/me/models` plus the admin routes. */
function installMeGateway(token: string): { calls: string[] } {
  const calls: string[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${url.pathname}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
    const request = new Request(url, {
      method,
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (url.pathname === '/api/me/models') return meModelsRoute.GET(request);
    // Anything else is dispatched to the administrator surface, so a refusal is the
    // real 403 of `withAdmin` rather than a stub this file invented.
    if (url.pathname === '/api/admin/model-routes' && method === 'GET') {
      return modelRoutesRoute.GET(request);
    }
    throw new Error(`me-models boundary: unmapped ${method} ${url.pathname}`);
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return { calls };
}

function memberToken(username: string, tier: 'basic' | 'standard' | 'premium'): string {
  const member = createUser({ username, password: 'Zx9-Quiet-Vale', role: 'member', tier });
  return createSession(member.id, { userAgent: 'vitest-me-models-boundary' }).token;
}

/** One route-backed catalog row plus one plain upstream entry, exactly as the API builds them. */
function seedCatalog(): void {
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

const VIEW_PROPS = {
  loading: false,
  fetching: false,
  error: null,
  onRefresh: () => undefined,
};

function renderView(
  models: readonly MyModelPublic[],
  tier: 'basic' | 'standard' | 'premium',
): string {
  return renderToStaticMarkup(<MeModelsView {...VIEW_PROPS} models={models} tier={tier} />);
}

beforeEach(() => {
  prepareGatewayEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
  route.pathname = '/console/models';
});

describe('acceptance 5: /console/models is the member surface inside the real shell', () => {
  it('renders the member model page, never the administrator matrix or the mask', () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error('the member model page must not fetch during its first paint');
    }) as typeof fetch;
    let markup = '';
    try {
      markup = renderShell({ status: 'authenticated', user: MEMBER }, <ModelsPanel />);
    } finally {
      globalThis.fetch = original;
    }
    expect(markup).toContain('Models you can call');
    expect(markup).not.toContain('Model authorization');
    expect(markup).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    // The page belongs to the member, so it is not an administrator dead end.
    expect(markup).toContain('aria-label="Console sections"');
    expect(calls).toEqual([]);
  });

  it('still keeps the administrator matrix for an administrator', () => {
    const markup = renderShell({ status: 'authenticated', user: ADMIN }, <ModelsPanel />);
    expect(markup).toContain('Model authorization');
    expect(markup).not.toContain('Models you can call');
  });
});

describe('acceptance 5: the gateway payload renders as the console promises', () => {
  it('shows displayName first, marks the route row and states the own plan', async () => {
    seedCatalog();
    const { calls } = installMeGateway(memberToken('route-reader', 'standard'));
    const models = await getMyModels();

    // The only endpoint the member surface may touch is the self-service one.
    expect(calls).toEqual(['GET /api/me/models']);
    expect(calls.filter((call) => call.includes('/api/admin'))).toEqual([]);

    const markup = renderView(models, 'standard');
    // displayName first, with the callable id still visible.
    expect(markup).toContain('Alpha route');
    expect(markup).toContain('route-alpha');
    // The route-backed row is marked; the plain entry keeps its own provider label.
    expect(markup).toContain('>route<');
    expect(markup).toContain('openai');
    expect(markup).toContain('Served by two upstreams');
    // The caller's own plan, and no administrator control of any kind.
    expect(markup).toContain('Standard plan');
    expect(markup).not.toContain('role="switch"');
    expect(markup).not.toContain('<form');
    expect(markup).not.toContain('<input');
    // A member never sees an upstream credential or a base_url.
    expect(markup).not.toContain(UPSTREAM_KEY);
    expect(markup).not.toContain('anthropic-base-canary.invalid');
  });

  it('marks a premium member with their own plan', async () => {
    seedCatalog();
    installMeGateway(memberToken('premium-reader', 'premium'));
    const models = await getMyModels();
    expect(renderView(models, 'premium')).toContain('Premium plan');
  });

  it('follows the tier matrix: one closed grant cell empties that tier only', async () => {
    seedCatalog();
    // Close the route's public model name for `standard` only.
    setTierGrant('route-alpha', 'standard', false);

    installMeGateway(memberToken('route-reader', 'standard'));
    const standardModels = await getMyModels();
    expect(standardModels.map((model) => model.modelId)).toEqual(['gpt-4o']);
    expect(renderView(standardModels, 'standard')).not.toContain('Alpha route');

    // Another account on another plan still sees it: the matrix is per tier.
    installMeGateway(memberToken('premium-reader', 'premium'));
    const premiumModels = await getMyModels();
    expect(premiumModels.map((model) => model.modelId)).toContain('route-alpha');
    expect(renderView(premiumModels, 'premium')).toContain('Alpha route');
  });

  it('proves the session really is a member before claiming "no admin request"', async () => {
    seedCatalog();
    ensureBootstrapAdmin();
    const { calls } = installMeGateway(memberToken('route-reader', 'standard'));
    const models = await getMyModels();
    expect(models.map((model) => model.modelId)).toContain('route-alpha');
    expect(calls).toEqual(['GET /api/me/models']);

    // A member token on the administrator surface is refused, so the assertion above is
    // meaningful: the page could not have used it even if it had tried.
    const refusal = await listModelRoutes().catch((error: unknown) => error);
    expect(refusal).toMatchObject({ status: 403 });
  });
});
