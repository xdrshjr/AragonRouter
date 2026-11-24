/**
 * The guest-navigation guard: what a signed-out visitor is stopped from doing.
 *
 * `AuthGuard` wraps the console rail in a click handler that asks
 * `shouldGuardConsoleNavigation` before it lets a navigation through. Every header and rail
 * link therefore has two possible behaviours, and until this file existed only the console
 * paths were covered - `/` was not, which is exactly the path the wordmark now points at.
 *
 * The three cases below are the contract: the site root is open to everyone, an account page
 * still asks a guest to sign in, and a signed-in account is never stopped.
 */

import { describe, expect, it } from 'vitest';
import { shouldGuardConsoleNavigation } from '@/components/console/nav';

const ORIGIN = 'https://router.test';

describe('shouldGuardConsoleNavigation', () => {
  it('lets a guest reach the marketing root', () => {
    // Without this the rail's wordmark popped the sign-in dialog instead of going home, so
    // "the logo goes to the landing page" was only true for signed-in accounts.
    expect(shouldGuardConsoleNavigation('/', ORIGIN, true)).toBe(false);
  });

  it('still asks a guest to sign in for an account page', () => {
    expect(shouldGuardConsoleNavigation('/console/keys', ORIGIN, true)).toBe(true);
    expect(shouldGuardConsoleNavigation('/console', ORIGIN, true)).toBe(true);
  });

  it('never guards a signed-in account', () => {
    expect(shouldGuardConsoleNavigation('/', ORIGIN, false)).toBe(false);
    expect(shouldGuardConsoleNavigation('/console/keys', ORIGIN, false)).toBe(false);
  });

  it('treats another origin as guarded, whatever the path is', () => {
    expect(shouldGuardConsoleNavigation('https://elsewhere.test/', ORIGIN, true)).toBe(true);
    // `//host` is a protocol-relative URL in the browser, so it resolves off-site too.
    expect(shouldGuardConsoleNavigation('//elsewhere.test/', ORIGIN, true)).toBe(true);
  });

  it('keeps the public console pages open to a guest', () => {
    // `/console/docs` and `/console/install` are the two `public: true` entries in the rail.
    expect(shouldGuardConsoleNavigation('/console/docs', ORIGIN, true)).toBe(false);
    expect(shouldGuardConsoleNavigation('/console/install', ORIGIN, true)).toBe(false);
  });

  it('guards anything it cannot parse', () => {
    expect(shouldGuardConsoleNavigation('::not a url::', ORIGIN, true)).toBe(true);
  });
});
