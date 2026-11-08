/**
 * WP route-console-ui: acceptance 1 through the *real* console shell.
 *
 * `tests/ui/model-routes-ui.test.tsx` renders `RoutesPanel` on its own and checks the
 * pure rule (`resolveShellAccess`). What a visitor actually meets is `AuthGuard`: the
 * rail, the top bar and the decision between the sign-in mask, the
 * "administrator access required" mask and the page. This file pins that shipped path
 * for `/console/routes`:
 *
 *   - a member typing the URL gets `AdminRequiredMask` - not a blank area and not a
 *     panel that would answer 403 to every request;
 *   - the member rail does not offer the entry at all (no dead link);
 *   - a guest gets the sign-in mask;
 *   - an administrator gets the route console mounted, with the entry marked active;
 *   - none of the three renders reaches the network, because the masked branches never
 *     mount the panel (C-AUTH-CONTEXT / C-SHELL).
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
  GUEST_MASK_TITLE_KEY,
} from '@/components/auth/messages';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthGuard } from '@/components/console/AuthGuard';
import { RoutesPanel } from '@/components/console/routes/RoutesPanel';
import { CONSOLE_BASE_PATH, findNavItem } from '@/components/console/nav';
import type { UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { en } from './support/i18n';

/** Mutable route: every case here is about `/console/routes`. */
const route = vi.hoisted(() => ({ pathname: '/console/routes' as string | null }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

const ROUTES_HREF = `${CONSOLE_BASE_PATH}/routes`;
const MODELS_HREF = `${CONSOLE_BASE_PATH}/models`;
const USERS_HREF = `${CONSOLE_BASE_PATH}/users`;

/** Copy that only exists inside the mounted administrator panel. */
const PANEL_MARKERS = ['Model routing', 'Add route', 'Ordered by last edit'];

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

const ADMIN = account({ id: 'user-admin', username: 'admin', role: 'admin', tier: 'premium' });
const MEMBER = account();

/** Render the real console shell for a pinned session, as a browser would receive it. */
function renderShell(state: Partial<AuthSnapshot>): string {
  const child: ReactElement = <RoutesPanel />;
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>
        <AuthGuard>{child}</AuthGuard>
      </AuthProvider>
    </ToastProvider>,
  );
}

function countOf(html: string, needle: string): number {
  return html.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))?.length ?? 0;
}

function expectPanelNotMounted(html: string): void {
  for (const marker of PANEL_MARKERS) {
    expect(html, `the panel must not mount (${marker})`).not.toContain(marker);
  }
}

afterEach(() => {
  route.pathname = ROUTES_HREF;
});

describe('acceptance 1: a member never reaches /console/routes, only the mask', () => {
  it('a member at /console/routes gets the administrator notice, not a blank panel', () => {
    const html = renderShell({ status: 'authenticated', user: MEMBER });
    // Not blank, not a crash: the shell names the reason.
    expect(html.length).toBeGreaterThan(0);
    expect(html).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    expect(html).toContain(en(ADMIN_REQUIRED_DESCRIPTION_KEY));
    // The member is still inside the console (rail + top bar are rendered)...
    expect(html).toContain('aria-label="Console sections"');
    // ...but the route console itself never mounted.
    expectPanelNotMounted(html);
  });

  it('the member rail offers no Routes link, and does offer the pages it owns', () => {
    const html = renderShell({ status: 'authenticated', user: MEMBER });
    expect(html).not.toContain(`href="${ROUTES_HREF}"`);
    // The other administrator entries stay hidden too, so the rail cannot be a maze.
    expect(html).not.toContain(`href="${USERS_HREF}"`);
    expect(html).toContain(`href="${MODELS_HREF}"`);
  });

  it('a guest at /console/routes gets the sign-in mask and no Routes link', () => {
    const html = renderShell({ status: 'guest', registrationEnabled: true });
    expect(html).toContain(en(GUEST_MASK_TITLE_KEY));
    expect(html).not.toContain(`href="${ROUTES_HREF}"`);
    expectPanelNotMounted(html);
  });

  it('an administrator gets the route console mounted with the entry active', () => {
    const html = renderShell({ status: 'authenticated', user: ADMIN });
    expect(html).toContain('Model routing');
    expect(html).toContain('Add route');
    expect(html).toContain(`href="${ROUTES_HREF}"`);
    expect(html).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    // `aria-current="page"` marks the active row and only that row: the rail is rendered
    // twice (desktop rail + mobile drawer), so both counts agree.
    const activeMarks = countOf(html, 'aria-current="page"');
    const routesLinks = countOf(html, `href="${ROUTES_HREF}"`);
    expect(routesLinks).toBeGreaterThan(0);
    expect(activeMarks).toBe(routesLinks);
  });

  it('the top bar can title the page for a member who reached it by hand', () => {
    const item = findNavItem(ROUTES_HREF);
    expect(item.href).toBe(ROUTES_HREF);
    expect(en(item.labelKey)).toBe('Routes');
    expect(en(item.hintKey).length).toBeGreaterThan(0);
  });
});

describe('acceptance 1: no render of the shell touches the network', () => {
  it('issues no request for a guest, a member or an administrator', () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    // A first paint must not reach the network. The masked branches must not even
    // construct a querying component, which is what makes the member case safe.
    globalThis.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error('the route console must not fetch during its first paint');
    }) as typeof fetch;
    try {
      const guest = renderShell({ status: 'guest', registrationEnabled: true });
      const member = renderShell({ status: 'authenticated', user: MEMBER });
      const admin = renderShell({ status: 'authenticated', user: ADMIN });
      for (const html of [guest, member, admin]) expect(html.length).toBeGreaterThan(100);
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([]);
  });
});
