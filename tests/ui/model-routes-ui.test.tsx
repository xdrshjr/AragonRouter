/**
 * WP route-console-ui: the admin Routes page - navigation gate, role gate and rendering.
 *
 * Acceptance covered here:
 *   - `nav.ts` registers `/console/routes` as `adminOnly`, so a member's rail never shows
 *     it and a direct visit resolves to `admin-required` (`AdminRequiredMask`) instead of a
 *     blank panel;
 *   - the panel repeats the role check before creating any querying component, so a member
 *     or a guest mount issues no `/api/admin/**` request at all;
 *   - the list renders the public model name, the display name, the strategy, the pool
 *     count with the switched-off count, the enable switch and the update timestamp;
 *   - the preview renders the selected attempt order, the effective system prompt and the
 *     reason of every excluded candidate;
 *   - the editor locks the public model name once the route exists, counts the prompt
 *     against the backend ceiling and always shows the target-pool editor;
 *   - no route console module builds its own request or echoes a response body.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConsoleClientSource } from './support/console-client-source';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { en } from './support/i18n';

import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import {
  CONSOLE_BASE_PATH,
  NAV_ITEMS,
  isNavItemVisible,
  resolveShellAccess,
  visibleNavItems,
} from '@/components/console/nav';
import type {
  ModelRoutePublic,
  RoutePreviewPayload,
  RouteTargetPublic,
  UserPublic,
} from '@/components/console/types';
import { RouteListTable } from '@/components/console/routes/RouteListTable';
import { PreviewBody } from '@/components/console/routes/RoutePreviewDialog';
import { RoutesPanel } from '@/components/console/routes/RoutesPanel';
import { ToastProvider } from '@/components/ui/Toast';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const ROUTES_DIR = 'components/console/routes';
const ROUTES_HREF = `${CONSOLE_BASE_PATH}/routes`;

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

const MEMBER = account();
const ADMIN = account({ id: 'user-admin', username: 'admin', role: 'admin', tier: 'premium' });

const GUEST_STATE: Partial<AuthSnapshot> = {
  status: 'guest',
  user: null,
  registrationEnabled: false,
};
const MEMBER_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: MEMBER,
  registrationEnabled: false,
};
const ADMIN_STATE: Partial<AuthSnapshot> = {
  status: 'authenticated',
  user: ADMIN,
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

function target(overrides: Partial<RouteTargetPublic> = {}): RouteTargetPublic {
  return {
    id: 'target-1',
    providerId: 'provider-1',
    providerName: 'Primary',
    protocol: 'anthropic',
    upstreamModelId: 'claude-sonnet-4-20250514',
    weight: 1,
    enabled: true,
    position: 0,
    ...overrides,
  };
}

function route(overrides: Partial<ModelRoutePublic> = {}): ModelRoutePublic {
  return {
    id: 'route-1',
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    description: 'Short answers',
    systemPrompt: 'Be brief.',
    strategy: 'weighted',
    enabled: true,
    maxAttempts: 3,
    targets: [target()],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Acceptance 1: navigation and the shell gate                                 */
/* -------------------------------------------------------------------------- */

describe('the Routes nav entry is administrator-only', () => {
  it('registers the entry with the module marker', () => {
    const item = NAV_ITEMS.find((candidate) => candidate.href === ROUTES_HREF);
    expect(item).toBeDefined();
    expect(item?.adminOnly).toBe(true);
    expect(item?.requiresAuth).toBeUndefined();
    expect(item?.exact).toBe(false);
    expect(en(item!.labelKey)).toBe('Routes');
  });

  it('keeps the entry out of every non-administrator rail', () => {
    const guest = visibleNavItems({ isAdmin: false, isAuthenticated: false });
    const member = visibleNavItems({ isAdmin: false, isAuthenticated: true });
    const admin = visibleNavItems({ isAdmin: true, isAuthenticated: true });
    expect(guest.map((item) => item.href)).not.toContain(ROUTES_HREF);
    expect(member.map((item) => item.href)).not.toContain(ROUTES_HREF);
    expect(admin.map((item) => item.href)).toContain(ROUTES_HREF);
    const entry = NAV_ITEMS.find((candidate) => candidate.href === ROUTES_HREF);
    expect(entry && isNavItemVisible(entry, { isAdmin: true, isAuthenticated: true })).toBe(true);
  });

  it('answers a member who types the URL with the administrator mask, not a blank panel', () => {
    expect(resolveShellAccess(ROUTES_HREF, { isAdmin: false, isAuthenticated: true })).toBe(
      'admin-required',
    );
    expect(resolveShellAccess(ROUTES_HREF, { isAdmin: false, isAuthenticated: false })).toBe(
      'sign-in',
    );
    expect(resolveShellAccess(ROUTES_HREF, { isAdmin: true, isAuthenticated: true })).toBe('open');
    // The path also belongs to its own nav item, so the topbar titles it correctly.
    expect(
      NAV_ITEMS.some((item) => item.href === ROUTES_HREF && ROUTES_HREF.startsWith(item.href)),
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 2: the panel gate                                                */
/* -------------------------------------------------------------------------- */

describe('the panel refuses a non-administrator before querying anything', () => {
  it('shows the administrator notice to a member', () => {
    const markup = renderFor(MEMBER_STATE, <RoutesPanel />);
    expect(markup).toContain('Administrator access required');
    // No list title, no table: the admin surface is not mounted at all.
    expect(markup).not.toContain('Model routes');
  });

  it('asks a guest to sign in', () => {
    const markup = renderFor(GUEST_STATE, <RoutesPanel />);
    expect(markup).toContain('Administrator access required');
    expect(markup).toContain('Sign in');
  });

  it('renders the route surface for an administrator', () => {
    const markup = renderFor(ADMIN_STATE, <RoutesPanel />);
    expect(markup).toContain('Model routing');
    expect(markup).toContain('Add route');
    expect(markup).toContain('Model routes');
    expect(markup).toContain('Ordered by last edit');
  });

  it('does not issue a request while rendering, whatever the role', () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    // A first paint must not reach the network: a static render is the first paint.
    globalThis.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error('the route console must not fetch during render');
    }) as typeof fetch;
    try {
      for (const state of [GUEST_STATE, MEMBER_STATE, ADMIN_STATE]) {
        expect(renderFor(state, <RoutesPanel />).length).toBeGreaterThan(100);
      }
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 3: the list                                                     */
/* -------------------------------------------------------------------------- */

describe('the route list shows what an operator has to decide with', () => {
  const rows = [
    route(),
    route({
      id: 'route-2',
      publicModelId: 'aragon-mixed',
      displayName: 'Mixed pool',
      description: null,
      systemPrompt: null,
      strategy: 'round-robin',
      enabled: false,
      maxAttempts: 5,
      targets: [
        target({ id: 't1' }),
        target({
          id: 't2',
          enabled: false,
          position: 1,
          protocol: 'openai',
          providerName: 'Other',
        }),
      ],
    }),
  ];

  const markup = renderBare(
    <RouteListTable
      routes={rows}
      pendingIds={new Set()}
      enabledOverrides={{}}
      onToggleEnabled={() => undefined}
      onEdit={() => undefined}
      onPreview={() => undefined}
      onDelete={() => undefined}
      onAddRoute={() => undefined}
    />,
  );

  it('renders the public model name and the display name', () => {
    expect(markup).toContain('aragon-fast');
    expect(markup).toContain('Fast chat');
    expect(markup).toContain('aragon-mixed');
    expect(markup).toContain('Mixed pool');
  });

  it('renders the strategy and the failure budget', () => {
    expect(markup).toContain('Weighted');
    expect(markup).toContain('Round robin');
    expect(markup).toContain('3 attempts');
    expect(markup).toContain('5 attempts');
  });

  it('renders the target count with the switched-off count', () => {
    expect(markup).toContain('1 target');
    expect(markup).toContain('2 targets · 1 unavailable');
    expect(markup).toContain('anthropic + openai');
    expect(markup).toContain('1 target switched off');
  });

  it('renders an accessible enable switch per row plus the three actions', () => {
    expect(markup.match(/role="switch"/g) ?? []).toHaveLength(2);
    expect(markup).toContain('aria-label="Disable aragon-fast"');
    expect(markup).toContain('aria-label="Enable aragon-mixed"');
    expect(markup).toContain('Preview');
    expect(markup).toContain('Edit');
    expect(markup).toContain('Delete');
  });

  it('renders the update timestamp in the table time format', () => {
    // `formatDateTime` is locale-independent: YYYY-MM-DD HH:MM:SS.
    expect(markup).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  });

  it('marks whether a system prompt is injected', () => {
    expect(markup).toContain('system prompt');
    expect(markup).toContain('no prompt');
  });

  it('offers the create action when there is nothing to list', () => {
    const empty = renderBare(
      <RouteListTable
        routes={[]}
        pendingIds={new Set()}
        enabledOverrides={{}}
        onToggleEnabled={() => undefined}
        onEdit={() => undefined}
        onPreview={() => undefined}
        onDelete={() => undefined}
        onAddRoute={() => undefined}
      />,
    );
    expect(empty).toContain('No model routes yet');
    expect(empty).toContain('Add a route');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 4: the preview                                                  */
/* -------------------------------------------------------------------------- */

describe('the preview shows the attempt order, the prompt and every exclusion', () => {
  const preview: RoutePreviewPayload = {
    routeId: 'route-1',
    publicModelId: 'aragon-mixed',
    displayName: 'Mixed pool',
    description: null,
    strategy: 'failover',
    enabled: true,
    maxAttempts: 2,
    protocol: 'anthropic',
    effectiveSystemPrompt: 'Answer in French.',
    selected: [
      {
        targetId: 'target-1',
        providerName: 'Primary',
        protocol: 'anthropic',
        upstreamModelId: 'claude-sonnet-4',
        weight: 1,
      },
    ],
    candidates: [
      {
        targetId: 'target-1',
        providerId: 'provider-1',
        providerName: 'Primary',
        protocol: 'anthropic',
        upstreamModelId: 'claude-sonnet-4',
        weight: 1,
        position: 0,
        order: 0,
        eligible: true,
        reason: null,
        message: null,
        coolingDown: false,
        consecutiveFailures: 0,
        cooldownUntil: null,
      },
      {
        targetId: 'target-2',
        providerId: 'provider-2',
        providerName: 'Other protocol',
        protocol: 'openai',
        upstreamModelId: 'gpt-4o',
        weight: 2,
        position: 1,
        order: null,
        eligible: false,
        reason: 'protocol_mismatch',
        message: 'provider speaks openai, this endpoint speaks anthropic',
        coolingDown: false,
        consecutiveFailures: 0,
        cooldownUntil: null,
      },
      {
        targetId: 'target-3',
        providerId: 'provider-3',
        providerName: 'Flaky',
        protocol: 'anthropic',
        upstreamModelId: 'claude-haiku',
        weight: 1,
        position: 2,
        order: 1,
        eligible: true,
        reason: null,
        message: null,
        coolingDown: true,
        consecutiveFailures: 2,
        cooldownUntil: 1_700_000_180_000,
      },
    ],
  };

  const markup = renderBare(<PreviewBody preview={preview} />);

  it('renders the selected target sequence in attempt order', () => {
    expect(markup).toContain('1 of 3 targets usable');
    expect(markup).toContain('claude-sonnet-4');
    expect(markup).toContain('first attempt');
    expect(markup).toContain('attempt 2');
  });

  it('renders the effective system prompt', () => {
    expect(markup).toContain('Answer in French.');
    expect(markup).toContain('characters');
  });

  it('renders the reason of every excluded candidate, protocol mismatch included', () => {
    expect(markup).toContain('Other protocol');
    expect(markup).toContain('provider speaks openai, this endpoint speaks anthropic');
    expect(markup).toContain('excluded');
  });

  it('marks a cooling-down candidate as tried last instead of removed', () => {
    expect(markup).toContain('Cooling down');
    expect(markup).toContain('tried last, not removed');
  });

  it('says that no prompt means an untouched body', () => {
    const none = renderBare(<PreviewBody preview={{ ...preview, effectiveSystemPrompt: null }} />);
    expect(none).toContain('left untouched');
  });

  it('warns when the pool cannot serve the endpoint at all', () => {
    const empty = renderBare(<PreviewBody preview={{ ...preview, selected: [] }} />);
    expect(empty).toContain('No target of this pool can serve the anthropic endpoint');
  });

  it('warns when the route itself is switched off', () => {
    const off = renderBare(<PreviewBody preview={{ ...preview, enabled: false }} />);
    expect(off).toContain('switched off');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 5: the editor and the module hygiene                             */
/* -------------------------------------------------------------------------- */

describe('the editor keeps the immutable name locked and the counter honest', () => {
  const editor = read(`${ROUTES_DIR}/RouteEditorDialog.tsx`);

  it('locks the public model name in edit mode and explains why', () => {
    expect(editor).toContain('readOnly={isEdit}');
    expect(editor).toContain('PUBLIC_MODEL_ID_LOCKED_NOTE');
    expect(read(`${ROUTES_DIR}/route-copy.ts`)).toContain('cannot be changed after the');
  });

  it('renders the character counter against the backend ceiling', () => {
    expect(editor).toContain('promptCounter(values.systemPrompt)');
    expect(editor).toContain('ROUTE_SYSTEM_PROMPT_MAX_LENGTH');
    expect(read(`${ROUTES_DIR}/route-copy.ts`)).toContain('ROUTE_SYSTEM_PROMPT_MAX_LENGTH');
  });

  it('edits the pool through the shared editor', () => {
    expect(editor).toContain('<TargetPoolEditor');
    const pool = read(`${ROUTES_DIR}/TargetPoolEditor.tsx`);
    for (const helper of ['addTargetRow', 'removeTargetRow', 'moveTargetRow', 'patchTargetRow']) {
      expect(pool).toContain(helper);
    }
  });

  it('creates through the typed client and reports failures through the copy layer', () => {
    expect(editor).toContain('createModelRoute(buildCreateRouteInput(values))');
    expect(editor).toContain(
      'updateModelRoute(route?.id ?? values.publicModelId, buildUpdateRouteInput(values))',
    );
    expect(editor).toContain('describeRouteFailure(action.error)');
  });

  it('previews through the preview endpoint and never re-implements a selection', () => {
    const dialog = read(`${ROUTES_DIR}/RoutePreviewDialog.tsx`);
    expect(dialog).toContain('previewModelRoute(route.id, protocol, signal)');
    expect(dialog).toContain('describeAttemptSequence(preview)');
    // The decision belongs to the kernel: no local sort/weight arithmetic on candidates.
    expect(dialog).not.toContain('.sort(');
  });
});

describe('module hygiene of the route console', () => {
  const files = readdirSync(join(SRC, ROUTES_DIR)).filter((name) => /\.tsx?$/.test(name));

  it('ships the panels the acceptance names', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'RoutesPanel.tsx',
        'RouteListTable.tsx',
        'RouteEditorDialog.tsx',
        'RoutePreviewDialog.tsx',
        'TargetPoolEditor.tsx',
        'RoutesAccessNotice.tsx',
        'route-copy.ts',
        'route-form.ts',
      ]),
    );
    // The page is a thin wrapper, like every other console page.
    expect(read('app/console/routes/page.tsx')).toContain('RoutesPanel');
  });

  it('never talks to the network itself and never reads a response body', () => {
    for (const name of files) {
      const source = read(`${ROUTES_DIR}/${name}`);
      expect(source, `${name} builds its own request`).not.toMatch(/\bfetch\(/);
      expect(source, `${name} reads a raw response body`).not.toContain('response.text()');
      expect(source, `${name} re-implements a client`).not.toMatch(/from '@\/lib/);
    }
  });

  it('keeps every admin call in the typed client', () => {
    const api = readConsoleClientSource();
    for (const call of [
      'listModelRoutes',
      'getModelRoute',
      'createModelRoute',
      'updateModelRoute',
      'deleteModelRoute',
      'previewModelRoute',
    ]) {
      expect(api).toContain(`export async function ${call}(`);
    }
    expect(api).toContain("'/model-routes'");
    expect(api).toContain('/preview?${query.toString()}');
  });
});
