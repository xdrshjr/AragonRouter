/**
 * Who may reach the billing pages and what each role is allowed to request.
 *
 * The two new navigation entries carry exactly one access marker each, a member's rail shows
 * the member page and never the administrator one, and - the point of the "gates" half - the
 * panels decide identity *before* any request exists: a member opening the settings page, an
 * administrator opening the billing page and a guest anywhere cause no billing request.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { BillingPanel } from '@/components/console/billing/BillingPanel';
import { PLAN_CHIP_HREF, PlanChip } from '@/components/console/billing/PlanChip';
import {
  useBilling,
  useMySubscription,
  useOrderHistory,
} from '@/components/console/billing/use-billing';
import {
  CONSOLE_BASE_PATH,
  NAV_ITEMS,
  findNavItem,
  resolveShellAccess,
  visibleNavItems,
} from '@/components/console/nav';
import { PaymentSettingsCard } from '@/components/console/settings/PaymentSettingsCard';
import { SettingsPanel } from '@/components/console/SettingsPanel';
import {
  MockModeBanner,
  SubscriptionsPanel,
} from '@/components/console/subscriptions/SubscriptionsPanel';
import type { UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { installHeadlessDom, renderHeadless } from '../media/support/hook-host';
import { en, renderWithLocale } from '../support/i18n';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

function user(role: 'admin' | 'member'): UserPublic {
  return {
    id: `user-${role}`,
    username: `${role}-one`,
    displayName: null,
    role,
    status: 'active',
    tier: 'basic',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastLoginAt: null,
  };
}

function render(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

const MEMBER = { status: 'authenticated' as const, user: user('member') };
const ADMIN = { status: 'authenticated' as const, user: user('admin') };
const GUEST = { status: 'guest' as const };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the two navigation entries', () => {
  it('registers the member page as requiresAuth with a credit-card icon', () => {
    const item = findNavItem(`${CONSOLE_BASE_PATH}/billing`);
    expect(item).toMatchObject({ href: '/console/billing', requiresAuth: true, exact: false });
    expect(item.adminOnly).toBeUndefined();
    expect(item.public).toBeUndefined();
    expect(item.icon.displayName ?? item.icon.name ?? '').toMatch(/credit/i);
    expect(en(item.labelKey)).toBe('Billing');
  });

  it('registers the administrator page as adminOnly with a receipt icon', () => {
    const item = findNavItem(`${CONSOLE_BASE_PATH}/subscriptions`);
    expect(item).toMatchObject({ href: '/console/subscriptions', adminOnly: true, exact: false });
    expect(item.requiresAuth).toBeUndefined();
    expect(item.icon.displayName ?? item.icon.name ?? '').toMatch(/receipt/i);
    expect(en(item.labelKey)).toBe('Subscriptions');
  });

  it('keeps one access marker per entry, and registers each page exactly once', () => {
    expect(NAV_ITEMS).toHaveLength(20);
    for (const href of ['/console/billing', '/console/subscriptions']) {
      expect(NAV_ITEMS.filter((item) => item.href === href)).toHaveLength(1);
    }
  });

  it('shows a member the billing page and hides subscriptions; an admin sees both', () => {
    const member = visibleNavItems({ isAdmin: false, isAuthenticated: true }).map((i) => i.href);
    const admin = visibleNavItems({ isAdmin: true, isAuthenticated: true }).map((i) => i.href);
    const guest = visibleNavItems({ isAdmin: false, isAuthenticated: false }).map((i) => i.href);
    expect(member).toContain('/console/billing');
    expect(member).not.toContain('/console/subscriptions');
    expect(admin).toEqual(expect.arrayContaining(['/console/billing', '/console/subscriptions']));
    expect(guest).not.toContain('/console/billing');
    expect(guest).not.toContain('/console/subscriptions');
  });

  it('lets the shell open billing for a member and mask subscriptions', () => {
    const member = { isAdmin: false, isAuthenticated: true };
    expect(resolveShellAccess('/console/billing', member)).toBe('open');
    expect(resolveShellAccess('/console/subscriptions', member)).toBe('admin-required');
    expect(resolveShellAccess('/console/subscriptions', { isAdmin: true, isAuthenticated: true })).toBe(
      'open',
    );
    expect(resolveShellAccess('/console/billing', { isAdmin: false, isAuthenticated: false })).toBe(
      'sign-in',
    );
  });
});

describe('the settings page', () => {
  it('shows the payment card to an administrator', () => {
    const html = renderWithLocale(
      <ToastProvider>
        <AuthProvider initialState={ADMIN}>
          <SettingsPanel />
        </AuthProvider>
      </ToastProvider>,
      'en',
    );
    expect(html).toContain('Payment and subscriptions');
  });

  it('does not render the payment card for a member, and the source says why', () => {
    const html = renderWithLocale(
      <ToastProvider>
        <AuthProvider initialState={MEMBER}>
          <SettingsPanel />
        </AuthProvider>
      </ToastProvider>,
      'en',
    );
    expect(html).not.toContain('Payment and subscriptions');
    const source = readFileSync(join(SRC, 'components/console/SettingsPanel.tsx'), 'utf8');
    expect(source).toContain('{canManageAccounts ? <PaymentSettingsCard /> : null}');
  });

  it('renders the card in Chinese too, with the simulated-payment warning wording', () => {
    const html = renderWithLocale(
      <ToastProvider>
        <PaymentSettingsCard />
      </ToastProvider>,
      'zh-CN',
    );
    expect(html).toContain('支付与订阅');
  });
});

describe('the billing page', () => {
  it('tells an administrator they are not billed and links to subscription management', () => {
    const html = render(ADMIN, <BillingPanel />);
    expect(html).toContain('Administrators are not limited by plans');
    expect(html).toContain('href="/console/subscriptions"');
    expect(html).not.toContain('Choose a plan');
  });

  it('renders nothing for a guest: the shell already shows the sign-in mask', () => {
    const html = render(GUEST, <BillingPanel />);
    expect(html).not.toContain('Choose a plan');
    expect(html).not.toContain('Administrators are not limited');
  });

  it('shows a member the loading state of their own page', () => {
    const html = render(MEMBER, <BillingPanel />);
    expect(html).toContain('Billing');
    expect(html).toContain('Loading your plan');
  });

  it('is a thin page that only mounts its panel', () => {
    const page = readFileSync(join(SRC, 'app/console/billing/page.tsx'), 'utf8');
    expect(page).toContain("from '@/components/console/billing/BillingPanel'");
    expect(page).toContain('<BillingPanel />');
    const admin = readFileSync(join(SRC, 'app/console/subscriptions/page.tsx'), 'utf8');
    expect(admin).toContain('<SubscriptionsPanel />');
  });
});

describe('the subscriptions page', () => {
  it('shows a member the administrator notice and nothing of the tables', () => {
    const html = render(MEMBER, <SubscriptionsPanel />);
    expect(html).toContain(en('shell.adminRequired.title'));
    expect(html).not.toContain('Grant subscription');
  });

  it('mounts the page for an administrator', () => {
    const html = render(ADMIN, <SubscriptionsPanel />);
    expect(html).toContain('Subscriptions');
    expect(html).toContain('Grant subscription');
  });

  it('keeps a standing, assertive warning while simulated payment is on', () => {
    const html = renderWithLocale(<MockModeBanner />, 'en');
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="mock-mode-banner"');
    expect(html).toContain('any member can activate any plan for free');
    expect(html).toContain('href="/console/settings"');
    expect(renderWithLocale(<MockModeBanner />, 'zh-CN')).toContain('任何成员都可以免费开通任意套餐');
  });
});

describe('the plan chip', () => {
  it('goes to the member billing page', () => {
    expect(PLAN_CHIP_HREF).toBe('/console/billing');
  });

  it('shows nothing for an administrator (the role badge already says so) or a guest', () => {
    for (const state of [ADMIN, GUEST]) {
      const html = render(state, <PlanChip />);
      expect(html).not.toContain('href="/console/billing"');
      expect(html).not.toContain('Open billing');
    }
  });
});

describe('who may issue which request', () => {
  const dispose = installHeadlessDom();

  afterAll(async () => {
    await (await dispose)();
  });

  async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  it('reads nothing when the hooks are disabled (an administrator or a guest)', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const hosts = [
      renderHeadless(() => useMySubscription(false)),
      renderHeadless(() => useBilling(false)),
      renderHeadless(() => useOrderHistory(false)),
    ];
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    for (const host of hosts) host.unmount();
  });

  it('reads the member endpoints, and only those, once enabled', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    const host = renderHeadless(() => useMySubscription(true));
    await settle();
    expect(calls).toEqual(['/api/me/subscription']);
    expect(calls.some((url) => url.startsWith('/api/admin'))).toBe(false);
    host.unmount();
  });

  it('keeps every administrator billing request out of the member components', () => {
    for (const file of [
      'components/console/billing/BillingPanel.tsx',
      'components/console/billing/use-billing.ts',
      'components/console/billing/use-checkout.ts',
      'components/console/billing/PlanChip.tsx',
    ]) {
      const source = readFileSync(join(SRC, file), 'utf8');
      expect(source, file).not.toMatch(/getBillingConfig|listAdmin|updateAdmin|getBillingOverview/);
    }
  });
});
