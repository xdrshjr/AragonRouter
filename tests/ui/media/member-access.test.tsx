/**
 * AC-16 for the Studio: a member sees `/console/media`, a guest is masked, the nav still has
 * exactly one marker per item, and the Studio is named the same in the rail and on the page.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthGuard } from '@/components/console/AuthGuard';
import {
  NAV_ITEMS,
  findNavItem,
  isNavItemVisible,
  resolveShellAccess,
  visibleNavItems,
} from '@/components/console/nav';
import type { UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { en, zh } from '../support/i18n';

const route = vi.hoisted(() => ({ pathname: '/console/media' as string | null }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ replace: () => undefined, refresh: () => undefined, push: () => undefined }),
}));

const MEMBER: UserPublic = {
  id: 'user-member',
  username: 'member-one',
  displayName: 'Member One',
  role: 'member',
  status: 'active',
  tier: 'basic',
  createdAt: '2025-01-02T03:04:05.000Z',
  updatedAt: '2025-01-02T03:04:05.000Z',
  lastLoginAt: null,
};

const CHILD = <div data-testid="studio-mounted">studio</div>;

function renderShell(state: Partial<AuthSnapshot>, pathname: string): string {
  route.pathname = pathname;
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>
        <AuthGuard>{CHILD}</AuthGuard>
      </AuthProvider>
    </ToastProvider>,
  );
}

const MEMBER_VISIBILITY = { isAdmin: false, isAuthenticated: true };

describe('the navigation entry', () => {
  it('sits right after Models and is open to any signed-in account', () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(hrefs.indexOf('/console/media')).toBe(hrefs.indexOf('/console/models') + 1);
    const item = findNavItem('/console/media');
    expect(item).toMatchObject({ href: '/console/media', requiresAuth: true, exact: false });
    expect(item.adminOnly).toBeUndefined();
  });

  it('shows the Studio to members and only the public reference to guests', () => {
    expect(isNavItemVisible(findNavItem('/console/media'), MEMBER_VISIBILITY)).toBe(true);
    expect(visibleNavItems(MEMBER_VISIBILITY).map((entry) => entry.href)).toContain('/console/media');
    expect(visibleNavItems({ isAdmin: false, isAuthenticated: false }).map((item) => item.href))
      .toEqual(['/console/install', '/console/docs']);
  });

  it('keeps exactly fourteen items with exactly one access marker each', () => {
    expect(NAV_ITEMS).toHaveLength(14);
    for (const item of NAV_ITEMS) {
      const markers = [item.adminOnly === true, item.requiresAuth === true, item.public === true].filter(Boolean);
      expect(markers, item.href).toHaveLength(1);
    }
  });

  it('keeps the capability admin page away from a member', () => {
    expect(resolveShellAccess('/console/capabilities', MEMBER_VISIBILITY)).toBe('admin-required');
    expect(resolveShellAccess('/console/media', MEMBER_VISIBILITY)).toBe('open');
    expect(resolveShellAccess('/console/media/anything', MEMBER_VISIBILITY)).toBe('open');
    expect(resolveShellAccess('/console/media', { isAdmin: true, isAuthenticated: true })).toBe('open');
    expect(resolveShellAccess('/console/media', { isAdmin: false, isAuthenticated: false })).toBe('sign-in');
  });
});

describe('the rendered shell', () => {
  it('mounts the page for a member and lists it in the rail', () => {
    const html = renderShell({ status: 'authenticated', user: MEMBER }, '/console/media');
    expect(html).toContain('data-testid="studio-mounted"');
    expect(html).toContain('href="/console/media"');
    expect(html).not.toContain('href="/console/capabilities"');
  });

  it('answers a guest with the sign-in mask and mounts nothing', () => {
    const html = renderShell({ status: 'guest' }, '/console/media');
    expect(html).not.toContain('data-testid="studio-mounted"');
    expect(html).not.toContain('href="/console/media"');
  });

  it('masks the capability admin page for a member and mounts nothing', () => {
    const html = renderShell({ status: 'authenticated', user: MEMBER }, '/console/capabilities');
    expect(html).not.toContain('data-testid="studio-mounted"');
  });
});

describe('the Studio is named once', () => {
  it('uses the same name in the rail, the top bar and the page title, in both languages', () => {
    expect(en('nav.media.label')).toBe(en('media.page.title'));
    expect(zh('nav.media.label')).toBe(zh('media.page.title'));
    expect(zh('nav.media.label')).toBe('创作室');
  });
});
