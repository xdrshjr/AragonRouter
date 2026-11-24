/**
 * The whole shell in Chinese (AC-7, AC-9).
 *
 * `header-actions.test.tsx` pins the header; this file pins everything around it - the
 * rail, the two masks, the skip link and the footer - for the three states the shell can be
 * in. The assertion style is a blacklist of the English sentences the console shipped
 * before, plus the Chinese anchors that must appear: an English sentence that slipped back
 * in fails here even though the copy has a key.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AdminRequiredMask, GuestMask } from '@/components/auth/AccessMasks';
import { AuthProvider } from '@/components/auth/AuthProvider';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthGuard } from '@/components/console/AuthGuard';
import { Sidebar } from '@/components/console/Sidebar';
import { ToastProvider } from '@/components/ui/Toast';
import type { UserPublic } from '@/components/console/types';
import { en, renderWithLocale, zh } from './support/i18n';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

/** Mutable route so one mock can drive every shell render. */
const route = vi.hoisted(() => ({ pathname: '/console' as string | null }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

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

/** Render the real shell for one route and one pinned session, in one language. */
function renderShell(
  state: Partial<AuthSnapshot>,
  pathname: string | null,
  locale: 'en' | 'zh-CN',
): string {
  route.pathname = pathname;
  const panel = createElement('div', { 'data-testid': 'console-panel' });
  const guarded = createElement(AuthGuard, null, panel);
  const withProvider = createElement(AuthProvider, { initialState: state, children: guarded });
  const tree = createElement(ToastProvider, { children: withProvider });
  return renderWithLocale(tree as ReactNode, locale);
}

/** The English sentences the console shipped before this round. */
const EN_FRAGMENTS = [
  'Skip to content',
  en('shell.product.definition'),
  en('shell.product.tagline'),
  en('shell.product.intro'),
  'Platform',
  'Console sections',
  'Console navigation',
  'Sign in to open your pages',
  'Client traffic is served from',
  'AragonRouter relays requests to your configured upstreams',
  'Sign in to view this panel',
  'Administrator access required',
  'Open to your account',
  'Sign out',
  'Sign in',
  'Admin only',
  'Checking your session',
  'Overview',
  'Traffic, latency and errors',
  'API keys',
  'Providers',
  'Airports',
  'Models',
  'Routes',
  'Logs',
  'Users',
  'My credentials',
  'Settings',
];

const ZH_ANCHORS = [
  '跳到主要内容',
  zh('shell.product.definition'),
  '平台',
  '控制台分区',
  '控制台导航',
  // Documentation is the one public navigation entry.
  '调用文档',
  '概览',
];

describe('the guest shell speaks Chinese', () => {
  const markup = renderShell({ status: 'guest' }, '/console', 'zh-CN');

  it('shows Chinese anchors and no English shell sentence', () => {
    for (const anchor of ZH_ANCHORS) {
      expect(markup, `missing anchor ${anchor}`).toContain(anchor);
    }
    const offenders = EN_FRAGMENTS.filter((fragment) => markup.includes(fragment));
    expect(offenders, offenders.join(', ')).toEqual([]);
  });

  it('asks a guest to sign in, in Chinese', () => {
    expect(markup).toContain('登录后查看此面板');
    expect(markup).toContain('浏览外壳无需登录');
    expect(markup).toContain('打开完整登录页');
  });

  it('translates the rail copy that used to be English', () => {
    const rail = renderWithLocale(createElement(Sidebar), 'zh-CN');
    expect(rail).toContain('登录后即可打开你的页面');
    expect(rail).toContain('客户端流量由');
    expect(rail).toContain('转发');
    expect(rail).not.toContain(en('shell.product.definition'));
    expect(rail).not.toContain('Client traffic is served from');
  });
});

describe('the member shell speaks Chinese', () => {
  it('keeps the member pages open and names the account in Chinese', () => {
    const markup = renderShell(
      { status: 'authenticated', user: MEMBER },
      '/console/logs',
      'zh-CN',
    );
    expect(markup).toContain('成员');
    expect(markup).toContain('退出登录');
    expect(markup).toContain('概览');
    expect(markup).not.toContain('Administrator access required');
    expect(markup).not.toContain('>member<');
  });

  it('masks an administrator page with Chinese copy', () => {
    const markup = renderShell(
      { status: 'authenticated', user: MEMBER },
      '/console/users',
      'zh-CN',
    );
    expect(markup).toContain('需要管理员权限');
    expect(markup).toContain('对你开放的页面');
    expect(markup).not.toContain('Administrator access required');
    expect(markup).not.toContain('Open to your account');
  });
});

describe('the administrator shell speaks Chinese', () => {
  it('shows the admin badge and the rail entries in Chinese', () => {
    const markup = renderShell(
      { status: 'authenticated', user: ADMIN },
      '/console/keys',
      'zh-CN',
    );
    expect(markup).toContain('管理员');
    expect(markup).toContain('API 密钥');
    expect(markup).toContain('机场');
    expect(markup).toContain('我的凭证');
    expect(markup).toContain('退出登录');
  });
});

describe('英文外壳', () => {
  it('产品定义与导航均使用英文', () => {
    const markup = renderShell({ status: 'guest' }, '/console', 'en');
    for (const fragment of [
      'Skip to content',
      en('shell.product.definition'),
      'Platform',
      'Console sections',
      'Sign in to view this panel',
      'Overview',
      'Sign in',
    ]) {
      expect(markup, fragment).toContain(fragment);
    }
    expect(markup).not.toContain('登录');
    expect(markup).not.toContain(zh('shell.product.definition'));
  });
});

describe('the masks own their copy', () => {
  it('renders the guest mask from keys', () => {
    const markup = renderWithLocale(
      createElement(GuestMask, { onSignIn: () => undefined, loginHref: '/login?next=%2Fconsole' }),
      'zh-CN',
    );
    expect(markup).toContain('登录后查看此面板');
    expect(markup).toContain('/login?next=%2Fconsole');
  });

  it('renders the admin mask, role badge included, from keys', () => {
    const markup = renderWithLocale(
      createElement(AdminRequiredMask, { user: MEMBER, onSignOut: () => undefined }),
      'zh-CN',
    );
    expect(markup).toContain('需要管理员权限');
    expect(markup).toContain('成员');
    expect(markup).not.toContain('>member<');
  });

  it('keeps the shell modules free of hard-coded copy', () => {
    // A key per string is the rule; a literal sentence in the shell is the regression.
    for (const file of [
      'components/console/Topbar.tsx',
      'components/console/Sidebar.tsx',
      'components/console/AuthGuard.tsx',
      'components/auth/AccessMasks.tsx',
      'components/console/ThemeToggle.tsx',
      'components/console/LocaleToggle.tsx',
    ]) {
      const source = read(file);
      const attribute = /(?:aria-label|title|placeholder|loadingLabel)="([^"]{4,})"/g;
      const offenders = [...source.matchAll(attribute)]
        .map((match) => match[1] ?? '')
        .filter((value) => /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(value));
      expect(offenders, file).toEqual([]);
    }
  });
});

describe('the drawer and footer are localized too', () => {
  it('labels the mobile navigation drawer from the dictionary', () => {
    const markup = renderShell({ status: 'guest' }, '/console', 'zh-CN');
    expect(markup).toContain('控制台导航');
    expect(markup).not.toContain('Console navigation');
  });

  it('translates the footer note', () => {
    const markup = renderShell({ status: 'guest' }, '/console', 'zh-CN');
    expect(markup).toContain('凭证在静态存储时加密');
    expect(markup).not.toContain('never returned by this console');
  });
});

describe('static sanity of the shell sources', () => {
  it('never resolves a nav label at module scope', () => {
    // `AccessMasks` evaluates `visibleNavItems(...)` on import, so the table has to store
    // keys: a resolved string there would freeze the language of the first import.
    const nav = read('components/console/nav.ts');
    expect(nav).toContain('labelKey');
    expect(nav).toContain('hintKey');
    expect(nav).not.toMatch(/^\s+label: '/m);
    // Type-only import: `nav.ts` is reachable from a server component.
    expect(nav).toContain("import type { MessageKey } from '@/i18n/types';");
  });

  it('uses the shared timing constant for the clock, not Date.now() at render', () => {
    const shell = read('components/console/AuthGuard.tsx');
    expect(shell).not.toContain('Date.now()');
    const now = read('components/console/use-now.ts');
    expect(now).toContain('useState(() => Date.now())');
  });
});

describe('a detached render still works', () => {
  it('renders the sidebar with no provider, in English', () => {
    const markup = renderToStaticMarkup(createElement(Sidebar));
    expect(markup).toContain(en('shell.product.definition'));
  });
});

describe.each([['en', en], ['zh-CN', zh]] as const)('%s 产品介绍', (locale, t) => {
  const panel = 'data-testid="console-panel"';
  const mainOf = (markup: string) => {
    const main = /<main id="console-main"[^>]*>([\s\S]*?)<\/main>/.exec(markup);
    expect(main).not.toBeNull();
    return main![1]!;
  };

  it.each([
    [{ status: 'loading' }, false],
    [{ status: 'guest' }, false],
    [{ status: 'authenticated', user: MEMBER }, true],
    [{ status: 'authenticated', user: ADMIN }, true],
  ] as const)('概览介绍独立于会话与面板 %j', (state, hasPanel) => {
    for (const path of ['/console', '/console/']) {
      const main = mainOf(renderShell(state, path, locale));
      for (const key of ['shell.product.tagline', 'shell.product.intro'] as const) {
        expect(main.split(t(key))).toHaveLength(2);
      }
      expect(main.includes(panel)).toBe(hasPanel);
    }
  });

  it('空路径和子页沿用原有的面板权限', () => {
    for (const [path, user, hasPanel] of [
      [null, null, false], ['/console/unknown', null, false],
      ['/console/logs', MEMBER, true], ['/console/docs', null, true],
      ['/console/users', MEMBER, false],
    ] as const) {
      const state = user ? { status: 'authenticated', user } as const : { status: 'guest' } as const;
      const main = mainOf(renderShell(state, path, locale));
      expect(main).not.toContain(t('shell.product.tagline'));
      expect(main).not.toContain(t('shell.product.intro'));
      expect(main.includes(panel)).toBe(hasPanel);
    }
  });

  it('首页链接仅以字标命名，定义紧跟链接', () => {
    const rail = renderWithLocale(createElement(Sidebar), locale);
    const brand = /<a\b[^>]*href="\/"[^>]*>(.*?)<\/a><p\b[^>]*>([^<]+)<\/p>/s.exec(rail);
    expect(brand?.[1]).toContain('AragonRouter</span>');
    expect(brand?.[1]).not.toContain(t('shell.product.definition'));
    expect(brand?.[2]).toBe(t('shell.product.definition'));
  });

  it('字标指向站点根并带上本地化的目的地名称', () => {
    // The wordmark used to point at `/console`, so the one thing everybody tries first -
    // clicking the logo - went to the dashboard instead of the marketing page.
    const rail = renderWithLocale(createElement(Sidebar), locale);
    const link = /<a\b[^>]*href="\/"[^>]*>/.exec(rail);
    expect(link?.[0]).toContain(`aria-label="${t('shell.brand.home')}"`);
  });
});
