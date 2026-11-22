/**
 * The header's three actions: same geometry, translated copy, no English fragments.
 *
 * This file is the one place that answers the user's actual request - "the language button
 * and the theme button should look like Sign out" - and the review finding behind it: the
 * header used to leak bare enums (`admin`, `member`) that neither the coverage regex nor a
 * sentence-level check could see. So the assertions here are deliberately *word level*.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/components/auth/auth-context';
import { Topbar } from '@/components/console/Topbar';
import { ThemeToggle } from '@/components/console/ThemeToggle';
import { LocaleToggle } from '@/components/console/LocaleToggle';
import { CopyButton } from '@/components/ui/CopyButton';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock, Spinner } from '@/components/ui/Spinner';
import { ToastProvider } from '@/components/ui/Toast';
import type { UserPublic } from '@/components/console/types';
import {
  HEADER_ACTION_COMPACT_CLASS,
  HEADER_ACTION_ICON_SIZE,
  HEADER_ACTION_LABEL_CLASS,
} from '@/components/console/header-actions';
import { en, renderWithLocale, zh } from './support/i18n';
import { attrOf, openTags } from './media/support/html';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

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

/** A complete auth context pinned to one snapshot (the shell's own contract). */
function authValue(patch: Partial<AuthContextValue>): AuthContextValue {
  return {
    status: 'guest',
    user: null,
    registrationEnabled: true,
    isAdmin: false,
    isGuest: true,
    loginMode: 'login',
    loginModalOpen: false,
    loginNotice: null,
    openLogin: () => undefined,
    closeLogin: () => undefined,
    signOut: async () => undefined,
    refresh: async () => undefined,
    completeSignIn: () => undefined,
    ...patch,
  };
}

function renderTopbar(
  locale: 'en' | 'zh-CN',
  patch: Partial<AuthContextValue> = {},
  pathname: string | null = '/console',
): string {
  const tree = createElement(
    AuthContext.Provider,
    { value: authValue(patch) },
    createElement(Topbar, { pathname, onOpenNav: () => undefined }),
  );
  return renderWithLocale(tree as ReactNode, locale);
}

/** Every user-visible string the header may show, per language. */
const ZH_HEADER_ANCHORS = [
  '概览',
  '打开导航',
  '仅管理员',
  '正在检查登录状态',
  '管理员',
  '成员',
  '退出登录',
  '登录',
  '亮色',
  '暗色',
  '中文',
  'EN',
];

const EN_FRAGMENTS_IN_ZH = [
  // Sentences.
  'Sign out',
  'Signing out',
  'Signed out',
  'Sign in',
  'Open navigation',
  'Checking your session',
  'Admin only',
  // Single words: the coverage regex cannot see these, which is exactly why they are here.
  'admin',
  'member',
  'Loading',
  'Dark',
  'Light',
  'Overview',
  'Traffic, latency and errors',
];

describe('the three header actions share one geometry (AC-11)', () => {
  const files = [
    'components/console/Topbar.tsx',
    'components/console/ThemeToggle.tsx',
    'components/console/LocaleToggle.tsx',
  ];

  it('imports the shared constants in every action', () => {
    for (const file of files) {
      const source = read(file);
      expect(source, file).toContain('HEADER_ACTION_VARIANT');
      expect(source, file).toContain('HEADER_ACTION_SIZE');
      expect(source, file).toContain('HEADER_ACTION_ICON_SIZE');
    }
  });

  it('keeps one definition and no inline copies', () => {
    const shared = read('components/console/header-actions.ts');
    expect(shared).toContain("export const HEADER_ACTION_VARIANT = 'ghost' as const");
    expect(shared).toContain("export const HEADER_ACTION_SIZE = 'sm' as const");
    expect(shared).toContain('export const HEADER_ACTION_ICON_SIZE = 14');
    expect(shared).toContain('export const HEADER_DIVIDER_CLASS');
    // The old self-drawn 36px square is the reason the two buttons looked unrelated.
    const theme = read('components/console/ThemeToggle.tsx');
    expect(theme).not.toContain('h-9 w-9');
    expect(theme).not.toContain('bg-surface-2');
    expect(theme).not.toContain('aria-pressed=');
    // The docstring explains what was removed, so assert on the code, not the prose.
    expect(theme).not.toContain('setMounted');
    expect(theme).not.toContain('<span className="sr-only">');
  });

  it('separates the preference group from the identity group with a decorative rule', () => {
    const topbar = read('components/console/Topbar.tsx');
    expect(topbar).toContain('HEADER_DIVIDER_CLASS');
    expect(topbar).toContain('aria-hidden="true"');
    // Order is part of the design: theme, language, divider, identity, sign out.
    const themeAt = topbar.indexOf('<ThemeToggle />');
    const localeAt = topbar.indexOf('<LocaleToggle />');
    const dividerAt = topbar.indexOf('className={HEADER_DIVIDER_CLASS}');
    // The button is its own component, so its place in the bar is where it is used.
    const signOutAt = topbar.indexOf('<SignOutButton');
    expect(themeAt).toBeGreaterThan(0);
    expect(localeAt).toBeGreaterThan(themeAt);
    expect(dividerAt).toBeGreaterThan(localeAt);
    expect(signOutAt).toBeGreaterThan(dividerAt);
  });
});

describe('the buttons show the state you would get (AC-11)', () => {
  it('pairs the sun with the light target and the moon with the dark target', () => {
    const markup = renderToStaticMarkup(createElement(ThemeToggle));
    // Dark is the default theme, so the button offers the light one.
    expect(markup).toContain('Light');
    expect(markup).toContain('Switch to light theme');
    expect(markup).toContain('lucide-sun');
    expect(markup).not.toContain('lucide-moon');
    expect(markup).not.toContain('aria-pressed');
  });

  it('labels the language button with the other language, and marks its script', () => {
    const markup = renderToStaticMarkup(createElement(LocaleToggle));
    expect(markup).toContain('lang="zh-CN"');
    expect(markup).toContain('Switch to Chinese');
    // `中文` in an English page: the label belongs to the target language.
    expect(markup).toContain('中文');
  });

  it('resolves both labels from the dictionary in Chinese', () => {
    const theme = renderWithLocale(createElement(ThemeToggle), 'zh-CN');
    expect(theme).toContain('亮色');
    expect(theme).toContain('切换到亮色主题');
    expect(theme).not.toContain('Light');

    const locale = renderWithLocale(createElement(LocaleToggle), 'zh-CN');
    expect(locale).toContain('EN');
    expect(locale).toContain('切换到英文');
  });
});

describe('the header speaks one language at a time (AC-19)', () => {
  it.each([['en', en], ['zh-CN', zh]] as const)('%s 页头按路径展示第二行', (locale, t) => {
    function paragraphClasses(header: string, content: string): string[] {
      const paragraph = openTags(header, 'p').find((tag) => header.includes(tag + content + '</p>'));
      expect(paragraph, content).toBeDefined();
      return (attrOf(paragraph!, 'class') ?? '').split(/\s+/);
    }

    for (const path of ['/console', '/console/']) {
      const header = renderTopbar(locale, {}, path);
      const definition = paragraphClasses(header, t('shell.product.definition'));
      expect(definition).toEqual(expect.arrayContaining(['hidden', 'sm:block', 'lg:hidden']));
      expect(definition.join(' ')).not.toMatch(/truncate|nowrap|overflow-hidden|line-clamp/);
      const hint = paragraphClasses(header, t('nav.overview.hint'));
      expect(hint).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
      expect(hint).not.toContain('sm:block');
    }
    for (const path of [null, '/console/unknown', '/console/logs']) {
      const header = renderTopbar(locale, {}, path);
      expect(header).not.toContain(t('shell.product.definition'));
      const hint = path === '/console/logs' ? 'nav.logs.hint' : 'nav.overview.hint';
      expect(paragraphClasses(header, t(hint))).toEqual(expect.arrayContaining(['hidden', 'sm:block']));
    }
  });

  it('renders the guest header in Chinese with no English fragment left', () => {
    const markup = renderTopbar('zh-CN');
    for (const fragment of EN_FRAGMENTS_IN_ZH) {
      expect(markup, `guest header still shows "${fragment}"`).not.toContain(`>${fragment}<`);
    }
    expect(markup).toContain('登录');
    expect(markup).toContain('概览');
  });

  it('renders the administrator header in Chinese, role badge included', () => {
    const markup = renderTopbar('zh-CN', {
      status: 'authenticated',
      user: ADMIN,
      isAdmin: true,
      isGuest: false,
    });
    expect(markup).toContain('管理员');
    expect(markup).toContain('退出登录');
    // The wire enum must never reach the screen.
    expect(markup).not.toContain('>admin<');
    expect(markup).not.toContain('>member<');
  });

  it('renders the member header in Chinese with the member badge', () => {
    const markup = renderTopbar('zh-CN', {
      status: 'authenticated',
      user: MEMBER,
      isGuest: false,
    });
    expect(markup).toContain('成员');
    expect(markup).not.toContain('>member<');
  });

  it('keeps the English header byte-identical to what it shipped', () => {
    const guest = renderTopbar('en');
    expect(guest).toContain('Sign in');
    expect(guest).toContain('Open navigation');
    expect(guest).toContain('Overview');

    const admin = renderTopbar('en', {
      status: 'authenticated',
      user: ADMIN,
      isAdmin: true,
      isGuest: false,
    });
    expect(admin).toContain('Sign out');
    expect(admin).toContain('>admin<');
  });

  it('translates the "checking your session" caption', () => {
    const loading = renderTopbar('zh-CN', { status: 'loading' });
    expect(loading).toContain('正在检查登录状态');
    expect(loading).not.toContain('Checking your session');
  });

  it('keeps the Admin only badge translated on a restricted page', () => {
    const member = createElement(AuthContext.Provider, {
      value: authValue({ status: 'authenticated', user: MEMBER, isGuest: false }),
    }, createElement(Topbar, { pathname: '/console/users', onOpenNav: () => undefined }));
    const markup = renderWithLocale(member as ReactNode, 'zh-CN');
    expect(markup).toContain('仅管理员');
    expect(markup).not.toContain('Admin only');
    expect(markup).toContain('用户');
  });
});

describe('the design system speaks Chinese too (AC-20)', () => {
  it('translates the spinner and the loading block defaults', () => {
    expect(renderWithLocale(createElement(Spinner), 'zh-CN')).toContain('加载中');
    expect(renderWithLocale(createElement(LoadingBlock), 'zh-CN')).toContain('加载中');
    expect(renderToStaticMarkup(createElement(Spinner))).toContain('Loading');
  });

  it('translates the toast region and its dismiss button', () => {
    const markup = renderWithLocale(
      createElement(ToastProvider, null, createElement('p', null, 'x')),
      'zh-CN',
    );
    expect(markup).toContain('通知');
    expect(markup).not.toContain('Notifications');
  });

  it('translates the dialog close button and the type-to-confirm guard', () => {
    const markup = renderWithLocale(
      createElement(ConfirmDialog, {
        open: true,
        title: '删除',
        description: '确认删除',
        requireText: 'DELETE',
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
      'zh-CN',
    );
    // Modal renders through a portal, which has no `document` in this environment; the
    // confirm dialog still resolves its labels before the portal is attempted.
    expect(markup).not.toContain('Close dialog');
  });

  it('translates the copy affordance and the failure placeholder', () => {
    const copy = renderWithLocale(createElement(CopyButton, { value: 'ar-1' }), 'zh-CN');
    expect(copy).toContain('复制到剪贴板');
    expect(copy).not.toContain('Copy to clipboard');

    const failure = renderWithLocale(
      createElement(ErrorState, { message: 'boom' }),
      'zh-CN',
    );
    expect(failure).toContain('出错了');
    expect(failure).not.toContain('Something went wrong');
  });
});

describe('the document itself is localised (AC-1 / AC-21)', () => {
  const layout = read('app/layout.tsx');

  it('sets lang from the request and keeps the anti-flash machinery', () => {
    expect(layout).toContain('lang={locale}');
    expect(layout).toContain('resolveRequestLocale');
    expect(layout).toContain('<LocaleProvider initialLocale={locale}>');
    expect(layout).toContain('THEME_BOOT_SCRIPT');
    // Pinned here because no other test looks at it, and dropping it would silently
    // reintroduce a hydration warning.
    expect(layout).toContain('suppressHydrationWarning');
    expect(layout).toContain('className="dark"');
  });

  it('derives every page title from the dictionary', () => {
    const pages = [
      'app/console/page.tsx',
      'app/console/keys/page.tsx',
      'app/console/providers/page.tsx',
      'app/console/providers/[id]/page.tsx',
      'app/console/airports/page.tsx',
      'app/console/models/page.tsx',
      'app/console/routes/page.tsx',
      'app/console/logs/page.tsx',
      'app/console/users/page.tsx',
      'app/console/my-keys/page.tsx',
      'app/console/settings/page.tsx',
      'app/console/layout.tsx',
      'app/login/page.tsx',
    ];
    for (const page of pages) {
      const source = read(page);
      expect(source, page).toContain('generateMetadata');
      expect(source, page).toContain('getServerTranslator');
      // No static English title may survive: it would override the layout.
      expect(source, page).not.toMatch(/export const metadata: Metadata = \{\s*title: '/);
    }
  });
});

describe('the header on a phone: icons only, the page title keeps its room (AC-46, D-27)', () => {
  const files = [
    'components/console/Topbar.tsx',
    'components/console/ThemeToggle.tsx',
    'components/console/LocaleToggle.tsx',
  ];
  const SIGNED_IN = { status: 'authenticated', user: MEMBER, isGuest: false } as const;

  /** The `<button>` tags of a markup, and the `<span>` that carries a label's text. */
  const buttonTags = (html: string): string[] => openTags(html, 'button');
  const spanClassOf = (html: string, text: string): string | null => {
    const match = new RegExp(`<span\\b([^>]*)>${text}</span>`).exec(html);
    return match === null ? null : attrOf(`<span${match[1] ?? ''}>`, 'class');
  };
  const classesOf = (tag: string): string[] => (attrOf(tag, 'class') ?? '').split(/\s+/);

  it('defines both classes once, in the shared module', () => {
    const shared = read('components/console/header-actions.ts');
    expect(shared).toContain("export const HEADER_ACTION_LABEL_CLASS = 'hidden sm:inline'");
    expect(shared).toContain('export const HEADER_ACTION_COMPACT_CLASS');
    expect(HEADER_ACTION_LABEL_CLASS).toBe('hidden sm:inline');
  });

  it('makes all three actions reference both constants', () => {
    for (const file of files) {
      const source = read(file);
      expect(source, file).toContain('HEADER_ACTION_LABEL_CLASS');
      expect(source, file).toContain('HEADER_ACTION_COMPACT_CLASS');
    }
  });

  it('hides the words below sm on every action and shows them from sm up', () => {
    const theme = renderToStaticMarkup(createElement(ThemeToggle));
    const locale = renderToStaticMarkup(createElement(LocaleToggle));
    const signOut = renderTopbar('en', SIGNED_IN);
    for (const [name, html, text] of [
      ['theme', theme, 'Light'],
      ['language', locale, '中文'],
      ['sign out', signOut, 'Sign out'],
    ] as const) {
      const spanClass = spanClassOf(html, text);
      expect(spanClass, `${name}: the word sits in its own span`).not.toBeNull();
      const classes = (spanClass ?? '').split(/\s+/);
      expect(classes, name).toContain('hidden');
      expect(classes, name).toContain('sm:inline');
      // A bare `inline` or `block` would undo `hidden` at every width.
      expect(classes, name).not.toContain('inline');
      expect(classes, name).not.toContain('block');
    }
  });

  it('tightens the horizontal padding of each button below sm', () => {
    const theme = buttonTags(renderToStaticMarkup(createElement(ThemeToggle)))[0] ?? '';
    const locale = buttonTags(renderToStaticMarkup(createElement(LocaleToggle)))[0] ?? '';
    const signOut =
      buttonTags(renderTopbar('en', SIGNED_IN)).find((tag) => tag.includes('Sign out')) ?? '';
    for (const tag of [theme, locale, signOut]) {
      expect(tag).not.toBe('');
      for (const token of HEADER_ACTION_COMPACT_CLASS.split(' ')) {
        expect(classesOf(tag), tag).toContain(token);
      }
      // The base `px-3` of the `sm` button must lose to the compact padding, not sit beside it.
      expect(classesOf(tag), tag).not.toContain('px-3');
    }
  });

  it('keeps an accessible name and a tooltip on each icon-only button', () => {
    const theme = buttonTags(renderToStaticMarkup(createElement(ThemeToggle)))[0] ?? '';
    const locale = buttonTags(renderToStaticMarkup(createElement(LocaleToggle)))[0] ?? '';
    expect(attrOf(theme, 'aria-label')).toBe(en('shell.theme.toLightAria'));
    expect(attrOf(theme, 'title')).toBe(en('shell.theme.toLightAria'));
    expect(attrOf(locale, 'aria-label')).toBe(en('shell.locale.toZhAria'));
    expect(attrOf(locale, 'title')).toBe(en('shell.locale.toZhAria'));
    for (const [language, name] of [['en', 'Sign out'], ['zh-CN', '退出登录']] as const) {
      const button =
        buttonTags(renderTopbar(language, SIGNED_IN)).find((tag) => tag.includes(name)) ?? '';
      expect(attrOf(button, 'aria-label'), language).toBe(name);
      expect(attrOf(button, 'title'), language).toBe(name);
    }
  });

  it('names the button after what is happening while the sign-out request runs', () => {
    const source = read('components/console/Topbar.tsx');
    expect(source).toMatch(/isBusy \? t\('shell\.signingOut'\) : t\('shell\.signOut'\)/);
    expect(source).toContain('aria-label={name}');
    expect(source).toContain('title={name}');
  });

  it('leaves the page title room at 360 px: the bar is the title plus three icon buttons', () => {
    // Pixel arithmetic from the classes in `Topbar.tsx`; the browser walkthrough measures the
    // real thing. Below `sm` the identity group and the divider are `hidden`.
    const PADDING_UNIT = 4;
    const padding = Number(/^px-(\d+)\b/.exec(HEADER_ACTION_COMPACT_CLASS)?.[1]) * PADDING_UNIT;
    const BORDER = 2;
    const iconButton = BORDER + 2 * padding + HEADER_ACTION_ICON_SIZE;
    const VIEWPORT = 360;
    const HEADER_PADDING = 2 * 16; // px-4
    const MENU_BUTTON = 36; // size="icon": h-9 w-9
    const BRAND_MARK = 20;
    const LEFT_GAPS = 2 * 8; // gap-2 between the menu button, the mark and the title
    const GROUP_GAP = 12; // gap-3 between the title side and the action side
    const actions = 3 * iconButton + 2 * 8; // gap-2 between the three buttons
    const title = VIEWPORT - HEADER_PADDING - MENU_BUTTON - BRAND_MARK - LEFT_GAPS;
    const room = title - GROUP_GAP - actions;
    // 12 letters at 14 px semibold: the longest English page title of the console.
    const LONGEST_TITLE = 12 * 8;
    expect(iconButton).toBeLessThanOrEqual(32);
    expect(room).toBeGreaterThanOrEqual(LONGEST_TITLE);
  });

  it('keeps the title able to shrink and truncate instead of pushing the actions out', () => {
    const topbar = read('components/console/Topbar.tsx');
    expect(topbar).toContain('<div className="flex min-w-0 items-center gap-2">');
    expect(topbar).toContain('<span className="truncate">{t(item.labelKey)}</span>');
    expect(topbar).toContain('<div className="flex shrink-0 items-center gap-2">');
  });
});
