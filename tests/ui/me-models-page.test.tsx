/**
 * WP route-console-ui: `/console/models` for a member.
 *
 * Acceptance covered here:
 *   - the member page is the *member* surface, not the administrator matrix, and a first
 *     paint of it issues no request at all - in particular no `/api/admin/**` request;
 *   - the rows render `displayName` first (falling back to the model id) and mark a
 *     route-backed row through `kind: 'route'` / `provider: 'route'`, so a virtual model is
 *     distinguishable from a plain upstream entry;
 *   - the caller's own plan is shown next to the list, because the list *is* the plan;
 *   - a guest still gets the "administrator access required" notice instead of a blank
 *     panel, which is what the page used to be for everybody.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConsoleClientSource } from './support/console-client-source';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { ModelsPanel } from '@/components/console/ModelsPanel';
import { MeModelsView } from '@/components/console/me/MeModelsPanel';
import type { MyModelPublic, UserPublic } from '@/components/console/types';
import { readTier } from '@/components/console/users/user-copy';
import { ToastProvider } from '@/components/ui/Toast';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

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

const MEMBER_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: account(),
  registrationEnabled: false,
};
const GUEST_STATE: Partial<AuthSnapshot> = {
  status: 'guest',
  user: null,
  registrationEnabled: false,
};
const ADMIN_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: account({ id: 'user-admin', username: 'admin', role: 'admin', tier: 'premium' }),
  registrationEnabled: true,
};

function renderFor(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

function renderBare(node: ReactElement): string {
  return renderToStaticMarkup(<ToastProvider>{node}</ToastProvider>);
}

/** A route row as `GET /api/me/models` publishes it (C-ME-MODELS). */
const ROUTE_ROW: MyModelPublic = {
  modelId: 'route-alpha',
  displayName: 'Alpha route',
  provider: 'route',
  note: 'Served by two upstreams',
  kind: 'route',
};

/** A plain catalog row: no display name, an upstream provider label. */
const UPSTREAM_ROW: MyModelPublic = {
  modelId: 'gpt-4o',
  displayName: null,
  provider: 'openai',
  note: null,
  kind: 'upstream',
};

const VIEW_PROPS = {
  loading: false,
  fetching: false,
  error: null,
  tier: 'standard' as const,
  onRefresh: () => undefined,
};

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the member model page is the member surface', () => {
  it('never issues a request while painting, and never reaches the admin surface', () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error('the member model page must not fetch during render');
    }) as typeof fetch;
    try {
      const markup = renderFor(MEMBER_STATE, <ModelsPanel />);
      expect(markup.length).toBeGreaterThan(300);
      // The member surface, not the administrator matrix.
      expect(markup).toContain('Models you can call');
      expect(markup).not.toContain('Model authorization');
      // The caller's own plan is part of the answer.
      expect(markup).toContain('Standard');
    } finally {
      globalThis.fetch = original;
    }
    expect(calls.filter((call) => call.includes('/api/admin'))).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('keeps the administrator matrix for an administrator', () => {
    const markup = renderFor(ADMIN_STATE, <ModelsPanel />);
    expect(markup).toContain('Model authorization');
    expect(markup).not.toContain('Models you can call');
  });

  it('still answers a guest with the access notice instead of a blank panel', () => {
    const markup = renderFor(GUEST_STATE, <ModelsPanel />);
    expect(markup).toContain('Administrator access required');
    expect(markup).toContain('Sign in');
  });
});

describe('a route row is rendered as the model a client calls', () => {
  const markup = renderBare(
    <MeModelsView {...VIEW_PROPS} models={[ROUTE_ROW, UPSTREAM_ROW]} />,
  );

  it('puts the display name first and keeps the callable model id visible', () => {
    expect(markup).toContain('Alpha route');
    expect(markup).toContain('route-alpha');
    // A row without a display name falls back to the model id instead of an empty cell.
    expect(markup).toContain('gpt-4o');
  });

  it('marks the route-backed row through its route provider label', () => {
    expect(markup).toContain('>route<');
    expect(markup).toContain('openai');
    expect(ROUTE_ROW.kind).toBe('route');
    expect(UPSTREAM_ROW.kind).toBe('upstream');
  });

  it('states the plan the list was granted on', () => {
    expect(markup).toContain('Standard plan');
    expect(markup).toContain('Your plan is Standard');
    expect(read('components/console/me/me-copy.ts')).toContain('export function meTierBadge');
  });

  it('uses the tier the session carries', () => {
    expect(readTier('premium')).toBe('premium');
    // An account without a usable plan fails closed to the lowest one, the same way the
    // server resolves a key whose owner vanished.
    expect(readTier(null)).toBe('basic');
  });

  it('renders the route note as the row description', () => {
    expect(markup).toContain('Served by two upstreams');
  });
});

describe('the console keeps one HTTP client for this surface too', () => {
  it('reads the member list through getMyModels only', () => {
    const panel = read('components/console/me/MeModelsPanel.tsx');
    expect(panel).toContain('getMyModels');
    expect(panel).not.toMatch(/\bfetch\(/);
    expect(panel).not.toContain('listModels(');
    const api = readConsoleClientSource();
    expect(api).toContain("meRequest('/models'");
  });

  it('types the additive kind on the member DTO', () => {
    const types = read('components/console/types.ts');
    expect(types).toContain("export type MyModelKind = 'route' | 'upstream'");
    expect(types).toContain('kind?: MyModelKind');
    expect(types).toContain("export const ROUTE_CATALOG_PROVIDER = 'route'");
  });
});
