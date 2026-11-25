/**
 * C-EGRESS acceptance: the Airports entry in the console navigation.
 *
 * The rail, the shell gate and the panel all read `NAV_ITEMS`, so the marking table is the
 * only place the question "who may see and enter `/console/airports`" is answered. Nothing
 * here renders: a navigation rule that broke would fail in exactly one place, and this file
 * is that place.
 */

import { describe, expect, it } from 'vitest';
import { en } from './support/i18n';
import {
  CONSOLE_BASE_PATH, NAV_ITEMS, findNavItem, isNavItemVisible, resolveShellAccess,
  visibleNavItems, type NavItem,
} from '@/components/console/nav';

const AIRPORTS_HREF = `${CONSOLE_BASE_PATH}/airports`;
const PROVIDERS_HREF = `${CONSOLE_BASE_PATH}/providers`;
const MODELS_HREF = `${CONSOLE_BASE_PATH}/models`;

const GUEST = { isAdmin: false, isAuthenticated: false };
const MEMBER = { isAdmin: false, isAuthenticated: true };
const ADMIN = { isAdmin: true, isAuthenticated: true };

function navItem(href: string): NavItem {
  const item = NAV_ITEMS.find((candidate) => candidate.href === href);
  if (!item) throw new Error(`nav item ${href} is missing`);
  return item;
}

describe('C-EGRESS: /console/airports is an administrator page', () => {
  it('registers the entry once, between Providers and Models', () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(hrefs).toContain(AIRPORTS_HREF);
    expect(hrefs.filter((href) => href === AIRPORTS_HREF)).toHaveLength(1);
    // "which upstream" and "which socket does the call leave from" are read together.
    expect(hrefs.indexOf(AIRPORTS_HREF)).toBe(hrefs.indexOf(PROVIDERS_HREF) + 1);
    expect(hrefs.indexOf(MODELS_HREF)).toBe(hrefs.indexOf(AIRPORTS_HREF) + 1);
    // Ten original entries, two media pages, two Agent pages, the public API reference and
    // the two billing pages (member `/console/billing`, administrator `/console/subscriptions`).
    expect(NAV_ITEMS).toHaveLength(19);
  });

  it('marks it adminOnly and nothing else, like the other instance-wide pages', () => {
    const item = navItem(AIRPORTS_HREF);
    expect(en(item.labelKey)).toBe('Airports');
    expect(en(item.hintKey)).toBe('Subscriptions, egress nodes and their health');
    expect(item.adminOnly).toBe(true);
    expect(item.requiresAuth).toBeUndefined();
    expect(item.exact).toBe(false);
    // The icon is a component the rail can render, not a name to look up.
    expect(item.icon).toBeTruthy();
  });

  it('keeps the entry out of the guest and member rails', () => {
    const guest = visibleNavItems(GUEST).map((item) => item.href);
    const member = visibleNavItems(MEMBER).map((item) => item.href);
    const admin = visibleNavItems(ADMIN).map((item) => item.href);
    expect(guest).toEqual(['/console/install', '/console/docs']);
    expect(member).not.toContain(AIRPORTS_HREF);
    expect(member).toContain(MODELS_HREF);
    expect(admin).toContain(AIRPORTS_HREF);
  });

  it('answers a member who types the URL with the administrator mask', () => {
    expect(resolveShellAccess(AIRPORTS_HREF, MEMBER)).toBe('admin-required');
    expect(resolveShellAccess(AIRPORTS_HREF, GUEST)).toBe('sign-in');
    expect(resolveShellAccess(AIRPORTS_HREF, ADMIN)).toBe('open');
    // A child of the page belongs to the page (it is not an `exact` entry).
    expect(resolveShellAccess(`${AIRPORTS_HREF}/nodes`, ADMIN)).toBe('open');
    expect(resolveShellAccess(`${AIRPORTS_HREF}/nodes`, MEMBER)).toBe('admin-required');
  });

  it('titles the topbar with the entry, for a member who reached it by hand', () => {
    expect(en(findNavItem(AIRPORTS_HREF).labelKey)).toBe('Airports');
    expect(findNavItem(`${AIRPORTS_HREF}/anything`).href).toBe(AIRPORTS_HREF);
    expect(isNavItemVisible(navItem(AIRPORTS_HREF), ADMIN)).toBe(true);
    expect(isNavItemVisible(navItem(AIRPORTS_HREF), MEMBER)).toBe(false);
  });
});
