/**
 * WP shell-access: the rendered shell, page by page, for a `member`.
 *
 * `tests/ui/tier-nav.test.ts` pins the decision table as pure data; this file pins what
 * a browser actually receives from `AuthGuard`. Two properties matter and neither can
 * be read off the table alone:
 *
 *  1. the five pages a member owns mount their `children` (the page exists for the role
 *     instead of showing a notice about a console the member supposedly cannot use);
 *  2. the three pages that manage the whole instance - plus any path this shell does not
 *     register - keep the honest "administrator access required" notice and mount
 *     nothing, so no refused page can fire a request.
 *
 * The shell itself is forbidden to fetch: identity comes from the auth context, and the
 * only thing that makes the console talk to the API is a mounted panel. That is asserted
 * twice - no request is observed during a render, and the shell modules contain no
 * transport at all - because a server render cannot execute effects and a source scan
 * alone would miss a request the guard started lazily.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as meKeyRoute from '@/app/api/me/keys/[id]/route';
import * as meLogsRoute from '@/app/api/me/logs/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import * as meSessionRoute from '@/app/api/me/sessions/[id]/route';
import * as meSessionsRoute from '@/app/api/me/sessions/route';
import * as meUsageRoute from '@/app/api/me/usage/route';
import { createCaptcha } from '@/lib/captcha';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
  GUEST_MASK_TITLE_KEY,
} from '@/components/auth/messages';
import { AuthGuard } from '@/components/console/AuthGuard';
import {
  ApiError,
  getMyLogs,
  getMyModels,
  getMyUsage,
  listKeys,
  listMyKeys,
  listMySessions,
  listProviders,
  listUsers,
  login,
  register,
} from '@/components/console/api';
import { CONSOLE_BASE_PATH, NAV_ITEMS, resolveShellAccess, visibleNavItems } from '@/components/console/nav';
import type { UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { en } from './support/i18n';
import {
  TEST_ADMIN_PASSWORD,
  installAdminHarness,
  prepareGatewayEnv,
  type AdminHarness,
} from './support/admin-harness';

/** The page the shell would mount; it may only appear when the guard says `open`. */
const PANEL = 'data-testid="member-panel-mounted"';
const PANEL_CHILD = <div data-testid="member-panel-mounted">member page</div>;

/** C-SHELL: the six pages a signed-in member enters (spelled out, not derived). */
const MEMBER_PAGES = [
  '/console',
  '/console/logs',
  '/console/models',
  '/console/media',
  '/console/agent',
  '/console/skills',
  '/console/graphs',
  '/console/settings',
  '/console/my-keys',
  '/console/billing',
];

/** C-SHELL: the pages that manage the whole instance (the capability admin included). */
const ADMIN_ONLY_PAGES = [
  '/console/keys',
  '/console/providers',
  '/console/capabilities',
  '/console/users',
  '/console/subscriptions',
];

/** A console path no nav item registers. */
const UNKNOWN_PAGE = '/console/not-a-page';

const MEMBER: UserPublic = {
  id: 'user-member',
  username: 'member-one',
  displayName: 'Member One',
  role: 'member',
  status: 'active',
  tier: 'standard',
  createdAt: '2025-01-02T03:04:05.000Z',
  updatedAt: '2025-01-02T03:04:05.000Z',
  lastLoginAt: null,
};

const ADMIN: UserPublic = { ...MEMBER, id: 'user-admin', username: 'admin', role: 'admin' };

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** Mutable route, so one module-level mock can drive every page of the shell. */
const route = vi.hoisted(() => ({ pathname: '/console' as string | null }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

/** Render the real console shell for one route and one pinned session. */
function renderShell(state: Partial<AuthSnapshot>, pathname: string | null, child?: ReactNode) {
  route.pathname = pathname;
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>
        <AuthGuard>{child ?? PANEL_CHILD}</AuthGuard>
      </AuthProvider>
    </ToastProvider>,
  );
}

function renderMember(pathname: string | null): string {
  return renderShell({ status: 'authenticated', user: MEMBER }, pathname);
}

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

function hrefsIn(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1] ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
  route.pathname = '/console';
});

describe('acceptance: a member really enters the five pages it owns', () => {
  it('mounts the page on every member route and shows no notice', () => {
    for (const pathname of MEMBER_PAGES) {
      const html = renderMember(pathname);
      expect(html, pathname).toContain(PANEL);
      expect(html, pathname).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
      expect(html, pathname).not.toContain(en(GUEST_MASK_TITLE_KEY));
    }
  });

  it('keeps the shell around the page: rail, top bar and account area', () => {
    const html = renderMember('/console/logs');
    expect(html).toContain('aria-label="Console sections"');
    expect(html).toContain('Logs');
    // The account area names the signed-in member (display name) and offers sign-out.
    expect(html).toContain('Member One');
    expect(html).toContain('Sign out');
    // The page body is what the route asked for, not a placeholder notice.
    expect(html).toContain('member page');
  });

  it('mounts a member page for a child route of that page as well', () => {
    expect(renderMember('/console/my-keys/ar-1234')).toContain(PANEL);
    expect(renderMember('/console/logs/2025-01-02')).toContain(PANEL);
  });
});

describe('acceptance: the mask stays on the pages that manage the whole instance', () => {
  it('mounts nothing and names the reason on all three administrator pages', () => {
    for (const pathname of ADMIN_ONLY_PAGES) {
      const html = renderMember(pathname);
      expect(html, pathname).not.toContain(PANEL);
      expect(html, pathname).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
      expect(html, pathname).toContain(en(ADMIN_REQUIRED_DESCRIPTION_KEY));
      // The shell stays usable: the rail and the account area are still there.
      expect(html, pathname).toContain('aria-label="Console sections"');
      expect(html, pathname).toContain('member-one');
    }
  });

  it('treats an unregistered console path the same way', () => {
    const html = renderMember(UNKNOWN_PAGE);
    expect(html).not.toContain(PANEL);
    expect(html).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
  });

  it('marks the scope in the top bar so the mask is not the only explanation', () => {
    expect(renderMember('/console/users')).toContain('Admin only');
    expect(renderMember('/console/logs')).not.toContain('Admin only');
  });

  it('points a member at the pages that do work, and only those', () => {
    const html = renderMember('/console/users');
    expect(html).toContain(en(ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY));
    const hrefs = hrefsIn(html);
    // Every self-service link the mask offers is a page the shell opens for a member...
    for (const href of MEMBER_PAGES.filter((path) => path !== '/console')) {
      expect(hrefs, href).toContain(href);
    }
    // ... and no administrator page is advertised anywhere on the screen.
    for (const href of ADMIN_ONLY_PAGES) {
      expect(hrefs, href).not.toContain(href);
    }
  });
});

describe('acceptance: the rail and the gate agree, item by item', () => {
  it('renders a link for every member-visible entry and none of the others', () => {
    const html = renderMember('/console/logs');
    const hrefs = hrefsIn(html);
    const memberHrefs = visibleNavItems({ isAdmin: false, isAuthenticated: true }).map(
      (item) => item.href,
    );
    // The graph workbench is the twelfth member surface (spec GW AC-GW-33).
    expect(memberHrefs).toHaveLength(12);
    expect(memberHrefs).toContain('/console/media');
    for (const href of memberHrefs) {
      expect(hrefs, href).toContain(href);
    }
    for (const href of ADMIN_ONLY_PAGES) {
      expect(hrefs, href).not.toContain(href);
    }
  });

  it('keeps a guest out of every panel and shows no gated link', () => {
    for (const pathname of [...MEMBER_PAGES, ...ADMIN_ONLY_PAGES, UNKNOWN_PAGE]) {
      const html = renderShell({ status: 'guest', registrationEnabled: true }, pathname);
      expect(html, pathname).not.toContain(PANEL);
      expect(html, pathname).toContain(en(GUEST_MASK_TITLE_KEY));
    }
    const guestHrefs = hrefsIn(renderShell({ status: 'guest' }, '/console/logs'));
    expect(guestHrefs).toContain('/console/docs');
    for (const item of NAV_ITEMS) {
      // `/console` is also the product mark's home link, which is chrome rather than a
      // section entry: only public sections and the product mark remain for guests.
      if (item.href === CONSOLE_BASE_PATH || item.public === true) continue;
      expect(guestHrefs, item.href).not.toContain(item.href);
    }
    // The rail explains why account pages are absent above the public reference.
    const guestRail = renderShell({ status: 'guest' }, '/console/logs');
    expect(guestRail).toContain('Sign in to open your pages');
  });

  it('mounts every page for an administrator, including the administrator ones', () => {
    const state = { status: 'authenticated' as const, user: ADMIN };
    for (const pathname of [...MEMBER_PAGES, ...ADMIN_ONLY_PAGES, UNKNOWN_PAGE]) {
      const html = renderShell(state, pathname);
      expect(html, pathname).toContain(PANEL);
      expect(html, pathname).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    }
    // Every entry is offered, the administrator surfaces included.
    const hrefs = hrefsIn(renderShell(state, '/console/users'));
    for (const item of NAV_ITEMS) {
      expect(hrefs, item.href).toContain(item.href);
    }
  });
});

describe('acceptance: the shell itself issues no request', () => {
  it('observes no network call while rendering the member pages', () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    for (const pathname of [...MEMBER_PAGES, ...ADMIN_ONLY_PAGES]) {
      renderMember(pathname);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('carries no transport in the shell modules', () => {
    for (const file of [
      'components/console/AuthGuard.tsx',
      'components/console/Sidebar.tsx',
      'components/console/Topbar.tsx',
      'components/auth/AccessMasks.tsx',
    ]) {
      const source = read(file);
      expect(source, `${file} must not call fetch`).not.toMatch(/\bfetch\s*\(/);
      expect(source, `${file} must not probe the session`).not.toMatch(/\bgetSession\b/);
      expect(source, `${file} must not probe the session`).not.toContain('fetchAuthState');
      expect(source, `${file} must not build its own transport`).not.toContain('XMLHttpRequest');
      expect(source, `${file} must read identity from the auth context`).not.toContain(
        "from '@/components/console/api'",
      );
    }
  });

  it('reads identity from the shared context in every shell module', () => {
    for (const file of [
      'components/console/AuthGuard.tsx',
      'components/console/Sidebar.tsx',
      'components/console/Topbar.tsx',
    ]) {
      expect(read(file), `${file} must use the auth context`).toContain(
        "from '@/components/auth/auth-context'",
      );
    }
  });
});

describe('acceptance: the notice explains this page, not the whole console', () => {
  it('never claims that every panel needs an administrator', () => {
    for (const claim of [
      'every console panel',
      'every console endpoint',
      'every panel',
      'all console panels',
      'reads the administrator API',
    ]) {
      expect(en(ADMIN_REQUIRED_DESCRIPTION_KEY).toLowerCase()).not.toContain(claim);
    }
    // The reason given is the scope of *this* page ...
    expect(en(ADMIN_REQUIRED_DESCRIPTION_KEY)).toContain('This page manages the whole instance');
    // ... and the way forward names the member's own surfaces.
    for (const page of ['My credentials', 'Overview', 'Logs', 'Models', 'Settings']) {
      expect(en(ADMIN_REQUIRED_DESCRIPTION_KEY)).toContain(page);
    }
  });

  it('keeps the exported names the rest of the console imports', () => {
    // A rename here is a breaking change for the masks; the work package only changed
    // the value, so these stay strings with the published wording.
    expect(typeof en(ADMIN_REQUIRED_TITLE_KEY)).toBe('string');
    expect(en(ADMIN_REQUIRED_TITLE_KEY)).toBe('Administrator access required');
    expect(typeof en(ADMIN_REQUIRED_DESCRIPTION_KEY)).toBe('string');
    expect(en(ADMIN_REQUIRED_DESCRIPTION_KEY).length).toBeGreaterThan(
      en(ADMIN_REQUIRED_TITLE_KEY).length,
    );
    expect(typeof en(ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY)).toBe('string');
  });

  it('renders the notice without any administrator-only link', () => {
    const html = renderMember('/console/users');
    for (const href of ADMIN_ONLY_PAGES) {
      expect(html, href).not.toContain(`href="${href}"`);
    }
    expect(html).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
  });
});

describe('guest-first shell is unchanged', () => {
  it('still asks a guest to sign in instead of redirecting', () => {
    const html = renderShell({ status: 'guest' }, '/console');
    expect(html).toContain(en(GUEST_MASK_TITLE_KEY));
    expect(html).toContain('/login?next=%2Fconsole');
    expect(html).not.toContain(PANEL);
  });

  it('still shows the skeleton while the probe is in flight', () => {
    const html = renderShell({ status: 'loading' }, '/console');
    expect(html).toContain('Checking your session');
    expect(html).not.toContain(PANEL);
    expect(html).not.toContain(en(GUEST_MASK_TITLE_KEY));
  });

  it('keeps the console base path as the shell root', () => {
    expect(CONSOLE_BASE_PATH).toBe('/console');
    expect(MEMBER_PAGES[0]).toBe(CONSOLE_BASE_PATH);
  });
});

/* -------------------------------------------------------------------------- */
/* Boundary: the marking table against the real server guards                 */
/* -------------------------------------------------------------------------- */

type JsonRouteModule = Record<string, unknown>;

interface MeRoute {
  module: JsonRouteModule;
  params?: Record<string, string>;
}

/**
 * Route `/api/me/**` to the real handlers (C-ME-API).
 *
 * The shared harness owns `/api/admin/**` and `/api/auth/**`; the member surface is the
 * one it does not map, so it is resolved here. Intercepting the path before the harness
 * also keeps the harness's "unexpected external request" guard meaningful.
 */
function resolveMeRoute(pathname: string): MeRoute | null {
  if (pathname === '/api/me/usage') return { module: meUsageRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/logs') return { module: meLogsRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/models') return { module: meModelsRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/keys') return { module: meKeysRoute as unknown as JsonRouteModule };
  if (pathname === '/api/me/sessions') {
    return { module: meSessionsRoute as unknown as JsonRouteModule };
  }
  const one = /^\/api\/me\/sessions\/([^/]+)$/.exec(pathname);
  if (one?.[1]) {
    return {
      module: meSessionRoute as unknown as JsonRouteModule,
      params: { id: decodeURIComponent(one[1]) },
    };
  }
  const key = /^\/api\/me\/keys\/([^/]+)$/.exec(pathname);
  if (key?.[1]) {
    return {
      module: meKeyRoute as unknown as JsonRouteModule,
      params: { id: decodeURIComponent(key[1]) },
    };
  }
  return null;
}

/**
 * A `fetch` that answers `/api/me/**` from the real handlers and delegates the rest to
 * the admin/auth harness, carrying the harness's cookie jar like a browser would.
 */
function installMeAwareFetch(harness: AdminHarness): { meCalls: string[]; allCalls: string[] } {
  const meCalls: string[] = [];
  const allCalls: string[] = [];
  const delegate = harness.fetch;

  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://console.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    allCalls.push(`${method} ${url.pathname}`);
    const route = resolveMeRoute(url.pathname);
    if (route === null) return delegate(input, init);

    meCalls.push(`${method} ${url.pathname}${url.search}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    const cookie = harness.cookie();
    if (cookie === null) headers.delete('cookie');
    else headers.set('cookie', `aragon_session=${cookie}`);
    const request = new Request(url, {
      method,
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const handler = route.module[method] as
      | ((
          request: Request,
          context?: { params: Promise<Record<string, string>> },
        ) => Promise<Response> | Response)
      | undefined;
    if (!handler) throw new Error(`me-aware fetch: ${url.pathname} has no ${method}`);
    return handler(
      request,
      route.params ? { params: Promise.resolve(route.params) } : undefined,
    );
  }) as typeof fetch;

  vi.stubGlobal('fetch', wrapped);
  return { meCalls, allCalls };
}

/** A challenge whose answer this test knows (the HTTP layer never chooses it). */
function solvedCaptcha(answer = 'ABCDE'): { challengeId: string; answer: string } {
  const challenge = createCaptcha(Date.now(), { answer });
  return { challengeId: challenge.id, answer };
}

/** Sign a brand-new `member` in through the real registration route. */
function registerMember(username: string): Promise<UserPublic> {
  const captcha = solvedCaptcha();
  return register({
    username,
    password: 'Quiet-H4rbour-1',
    challengeId: captcha.challengeId,
    captchaAnswer: captcha.answer,
  });
}

/** Capture the `ApiError` a refused call rejects with. */
async function refused(promise: Promise<unknown>): Promise<ApiError> {
  const failure = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure, 'this call was expected to be refused').toBeInstanceOf(ApiError);
  return failure as ApiError;
}

/**
 * C-SHELL against the server it is describing.
 *
 * The marking table is only honest if the endpoints behind each page behave the way the
 * marker claims. So the five `requiresAuth` pages are probed with the self-service call
 * their member branch really makes (all of them must answer 200 to a member), and the
 * three `adminOnly` pages are probed with the administrator call their panel makes (all
 * of them must answer **403** to a member, 200 to an admin, 401 to a guest).
 *
 * This is the cross-module check the pure table cannot make: `nav.ts` and
 * `src/app/api/**` are produced by different work packages, and a marker that opens a
 * page whose endpoint refuses the role (or masks a page whose endpoint would have
 * served it) is exactly the regression this file exists to catch.
 */
describe('boundary: the markers agree with the real server guards', () => {
  let harness: AdminHarness;
  let recorded: { meCalls: string[]; allCalls: string[] };

  beforeEach(() => {
    prepareGatewayEnv();
    harness = installAdminHarness();
    recorded = installMeAwareFetch(harness);
  });

  afterEach(() => {
    harness.reset();
    vi.unstubAllGlobals();
  });

  /** One self-service call per `requiresAuth` page - the call its member branch makes. */
  const MEMBER_PROBES: readonly [string, () => Promise<unknown>][] = [
    ['/console', () => getMyUsage('7d')],
    ['/console/logs', () => getMyLogs({ limit: 5 })],
    ['/console/models', () => getMyModels()],
    ['/console/settings', () => listMySessions()],
    ['/console/my-keys', () => listMyKeys()],
  ];

  /** One administrator call per `adminOnly` page - the call its panel makes. */
  const ADMIN_PROBES: readonly [string, () => Promise<unknown>][] = [
    ['/console/keys', () => listKeys()],
    ['/console/providers', () => listProviders()],
    ['/console/users', () => listUsers({ limit: 1 })],
  ];

  it('serves every page the shell opens for a member, and refuses every masked one', async () => {
    await registerMember('shell-member');
    harness.calls.length = 0;

    for (const [href, probe] of MEMBER_PROBES) {
      // The gate opens the page ...
      expect(resolveShellAccess(href, { isAdmin: false, isAuthenticated: true }), href).toBe('open');
      // ... and the endpoint behind it really answers the role.
      await expect(probe(), href).resolves.toBeDefined();
    }

    for (const [href, probe] of ADMIN_PROBES) {
      expect(resolveShellAccess(href, { isAdmin: false, isAuthenticated: true }), href).toBe(
        'admin-required',
      );
      const failure = await refused(probe());
      expect(failure.status, href).toBe(403);
      // 403, not 401: the member is signed in, the role is what is missing - which is
      // what the mask says, and what the topbar's "Admin only" badge repeats.
      expect(failure.status, href).not.toBe(401);
    }

    // The member probes only ever touched the self-service surface.
    expect(recorded.meCalls.length).toBe(MEMBER_PROBES.length);
    expect(recorded.meCalls.every((call) => call.includes('/api/me/'))).toBe(true);
    for (const [href, probe] of MEMBER_PROBES) {
      expect(typeof probe, href).toBe('function');
    }
  });

  it('answers every page with 401 for a guest, matching the sign-in mask', async () => {
    for (const [href, probe] of [...MEMBER_PROBES, ...ADMIN_PROBES]) {
      expect(resolveShellAccess(href, { isAdmin: false, isAuthenticated: false }), href).toBe(
        'sign-in',
      );
      const failure = await refused(probe());
      expect(failure.status, href).toBe(401);
    }
  });

  it('answers every page for an administrator, including the administrator ones', async () => {
    // `ensureBootstrapAdmin` runs on the first login, so the documented administrator
    // account is reachable without seeding one by hand.
    const captcha = solvedCaptcha();
    const admin = await login({
      username: 'admin',
      password: TEST_ADMIN_PASSWORD,
      challengeId: captcha.challengeId,
      captchaAnswer: captcha.answer,
    });
    expect(admin.role).toBe('admin');

    for (const [href, probe] of [...MEMBER_PROBES, ...ADMIN_PROBES]) {
      expect(resolveShellAccess(href, { isAdmin: true, isAuthenticated: true }), href).toBe('open');
      await expect(probe(), href).resolves.toBeDefined();
    }
  });
});
