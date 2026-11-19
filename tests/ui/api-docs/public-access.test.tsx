import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { AuthGuard } from '@/components/console/AuthGuard';
import { ToastProvider } from '@/components/ui/Toast';
import { isPublicConsolePath, shouldGuardConsoleNavigation, NAV_ITEMS }
  from '@/components/console/nav';

const route = vi.hoisted(() => ({ pathname: '/console/docs' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

describe('public documentation access', () => {
  it('places the exact public installation page immediately above docs', () => {
    const bottom = NAV_ITEMS.filter((item) => item.placement === 'bottom');
    expect(bottom.map((item) => item.href))
      .toEqual(['/console/install','/console/docs','/console/settings']);
    expect(isPublicConsolePath('/console/install')).toBe(true);
    expect(isPublicConsolePath('/console/install/anything')).toBe(false);
  });
  it('accepts only the registered exact documentation path', () => {
    expect(isPublicConsolePath('/console/docs')).toBe(true);
    expect(isPublicConsolePath('/console/docs/')).toBe(true);
    for (const path of ['/console/docs-extra', '/console/docs/private', '/console/keys', null]) {
      expect(isPublicConsolePath(path)).toBe(false);
    }
  });
  it('lets guests navigate to same-origin docs while guarding restricted links', () => {
    expect(shouldGuardConsoleNavigation('/console/docs#ai-video', 'https://router.test', true))
      .toBe(false);
    expect(shouldGuardConsoleNavigation('/console/keys', 'https://router.test', true)).toBe(true);
    expect(shouldGuardConsoleNavigation('https://elsewhere.test/console/docs',
      'https://router.test', true)).toBe(true);
  });
  it.each(['loading', 'guest'] as const)('renders the body during %s', (status) => {
    const html = renderToStaticMarkup(<ToastProvider>
      <AuthProvider initialState={{ status, user: null }}>
        <AuthGuard><p data-doc-body="true">reference</p></AuthGuard>
      </AuthProvider>
    </ToastProvider>);
    expect(html).toContain('data-doc-body="true"');
  });
});
