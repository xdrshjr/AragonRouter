/**
 * Rendered evidence for the two new screens and the new account column.
 *
 * The suite has no DOM (no jsdom, by design), so components are rendered with
 * `renderToStaticMarkup` exactly like the server would: enough to assert the matrix has
 * one switch per tier per model with an accessible name, that a guest never receives the
 * credential table, and that the account table really grew the Tier column. Source-level
 * assertions cover the parts a static render cannot reach (a `Modal` renders `null`
 * without `document`).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { GUEST_MASK_TITLE_KEY } from '@/components/auth/messages';
import { ADMIN_REQUIRED_TITLE_KEY } from '@/components/auth/messages';
import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { ModelsPanel } from '@/components/console/ModelsPanel';
import { MyKeysPanel } from '@/components/console/MyKeysPanel';
import { AuthGuard } from '@/components/console/AuthGuard';
import { ModelsAccessNotice } from '@/components/console/models/ModelsAccessNotice';
import { ModelMatrixTable } from '@/components/console/models/ModelMatrixTable';
import { Sidebar } from '@/components/console/Sidebar';
import { UsersTable } from '@/components/console/users/UsersTable';
import type { ModelPublic, UserPublic } from '@/components/console/types';
import { ToastProvider } from '@/components/ui/Toast';
import { en } from './support/i18n';

vi.mock('next/navigation', () => ({
  usePathname: () => '/console/my-keys',
  useRouter: () => ({
    replace: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
  }),
}));

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

function model(overrides: Partial<ModelPublic> = {}): ModelPublic {
  return {
    id: 'row-1',
    modelId: 'claude-sonnet-4',
    provider: 'Anthropic',
    note: null,
    enabled: true,
    createdAt: '2025-01-02T03:04:05.000Z',
    grants: { basic: true, standard: true, premium: true },
    ...overrides,
  };
}

function account(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 'user-1',
    username: 'member-one',
    displayName: 'Member One',
    role: 'member',
    status: 'active',
    tier: 'basic',
    createdAt: '2025-01-02T03:04:05.000Z',
    updatedAt: '2025-01-02T03:04:05.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

function renderMatrix(rows: readonly ModelPublic[]): string {
  return renderToStaticMarkup(
    <ModelMatrixTable
      rows={rows}
      pendingCells={new Set(['row-1:premium'])}
      pendingEnabled={new Set()}
      onToggleGrant={() => undefined}
      onToggleEnabled={() => undefined}
      onAddModel={() => undefined}
    />,
  );
}

function renderWithProviders(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

describe('the authorization matrix has one switch per model and tier', () => {
  it('renders a column per tier and one switch per cell', () => {
    const html = renderMatrix([model()]);
    for (const label of ['Model', 'Provider', 'Enabled', 'Basic', 'Standard', 'Premium']) {
      expect(html).toContain(label);
    }
    // One "enabled" switch plus three grant switches for a single model.
    expect((html.match(/role="switch"/g) ?? []).length).toBe(4);
  });

  it('names every switch after the model and the tier it governs', () => {
    const html = renderMatrix([model()]);
    expect(html).toContain('aria-label="Basic keys may call claude-sonnet-4"');
    expect(html).toContain('aria-label="Premium keys may call claude-sonnet-4"');
    expect(html).toContain('aria-label="Model claude-sonnet-4 available to the relay"');
  });

  it('reflects the stored grants, including a tier that is closed', () => {
    const html = renderMatrix([
      model({ grants: { basic: true, standard: false, premium: false } }),
    ]);
    // `aria-checked` appears once per cell; the enabled switch is on, one tier is on.
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('1 of 3 tiers');
    // The pending cell is marked while the write is in flight, not before it.
    expect(html).toContain('animate-pulse');
  });

  it('renders a new model as open for all three tiers (C-CATALOG default)', () => {
    const html = renderMatrix([model()]);
    expect(html).toContain('3 of 3 tiers');
    expect(html).not.toContain('aria-checked="false"');
  });

  it('offers the empty state with the documented default-open note', () => {
    const html = renderMatrix([]);
    expect(html).toContain('No models in the catalog yet');
    expect(html).toContain('A new model starts open for all three tiers');
    expect(html).toContain('Add a model');
  });

  it('shows the provider and the operator note, and a dash when the provider is unknown', () => {
    const html = renderMatrix([
      model({ provider: 'Anthropic', note: 'cheapest sonnet' }),
      model({ id: 'row-2', modelId: 'gpt-4o', provider: null }),
    ]);
    expect(html).toContain('Anthropic');
    expect(html).toContain('cheapest sonnet');
    expect(html).toContain('—');
  });
});

describe('a member is told why the matrix is closed to them', () => {
  it('renders the administrator notice, not an empty matrix', () => {
    const html = renderToStaticMarkup(
      <ModelsAccessNotice isGuest={false} onSignIn={() => undefined} />,
    );
    expect(html).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    expect(html).toContain('403');
    expect(html).not.toContain('role="switch"');
  });

  it('asks a guest to sign in first', () => {
    const html = renderToStaticMarkup(
      <ModelsAccessNotice isGuest onSignIn={() => undefined} />,
    );
    expect(html).toContain('Sign in');
    expect(html).toContain('model catalog');
  });
});

describe('the account table grew a Tier column', () => {
  it('renders the plan of each row', () => {
    const html = renderToStaticMarkup(
      <UsersTable
        rows={[account({ tier: 'premium' }), account({ id: 'u2', username: 'two' })]}
        currentUserId={null}
        onEdit={() => undefined}
        onResetPassword={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain('Tier');
    expect(html).toContain('Premium');
    expect(html).toContain('Basic');
  });
});

describe('/console/my-keys shows the credential table only to a signed-in account', () => {
  it('gives a guest the sign-in mask and no credential table', () => {
    const html = renderWithProviders(
      { status: 'guest', registrationEnabled: true },
      <MyKeysPanel />,
    );
    expect(html).toContain(en(GUEST_MASK_TITLE_KEY));
    expect(html).not.toContain('Your client keys');
  });

  it('renders the self-service header for a member', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: account({ tier: 'standard' }) },
      <MyKeysPanel />,
    );
    expect(html).toContain('Your client keys');
    expect(html).toContain('Standard tier');
    expect(html).toContain('x-api-key');
  });
});

describe('the two screens wire the published contracts, not a second client', () => {
  it('has a page for each new route that only mounts its panel', () => {
    const models = read('app/console/models/page.tsx');
    expect(models).toContain("from '@/components/console/ModelsPanel'");
    expect(models).toContain('<ModelsPanel />');
    expect(models).not.toMatch(/\bfetch\(/);
    expect(models).not.toContain('useAuth');

    const myKeys = read('app/console/my-keys/page.tsx');
    expect(myKeys).toContain("from '@/components/console/MyKeysPanel'");
    expect(myKeys).toContain('<MyKeysPanel />');
    expect(myKeys).not.toMatch(/\bfetch\(/);
    expect(myKeys).not.toContain('useAuth');
  });

  it('calls the matrix endpoints only through the typed client', () => {
    const panel = read('components/console/ModelsPanel.tsx');
    for (const fn of ['setModelGrant', 'updateModel', 'syncModels']) {
      expect(panel).toContain(`${fn}(`);
    }
    // Both reads are handed to the shared query hook, not called inline.
    expect(panel).toContain('useAdminQuery(listModels');
    expect(panel).toContain('getModelGrants');
    expect(panel).not.toMatch(/\bfetch\(/);
    expect(panel).toContain("from '@/components/console/api'");

    const myKeys = read('components/console/MyKeysPanel.tsx');
    expect(myKeys).toContain('useAdminQuery(listMyKeys');
    for (const fn of ['createMyKey', 'revokeMyKey']) {
      expect(myKeys).toContain(`${fn}(`);
    }
    expect(myKeys).not.toMatch(/\bfetch\(/);
  });

  it('reveals the plaintext once, with a copy button and never in the list', () => {
    const myKeys = read('components/console/MyKeysPanel.tsx');
    expect(myKeys).toContain('<CopyButton');
    expect(myKeys).toContain('created.key');
    expect(myKeys).toContain('This is the only time the full key is displayed');
    expect(myKeys).toContain('{row.keyPrefix}…');
    expect(myKeys).not.toMatch(/row\.key\b/);
    expect(myKeys).toContain('<ConfirmDialog');
    expect(myKeys).toContain('destructive');
  });

  it('states the default-open rule in the add dialog', () => {
    const dialog = read('components/console/models/AddModelDialog.tsx');
    expect(dialog).toContain('NEW_MODEL_NOTE');
    const copy = read('components/console/models/model-copy.ts');
    expect(copy).toContain('all three tiers switched on');
  });
});

describe('acceptance 1: a switch writes, toasts and rolls back on a refusal', () => {
  const panel = read('components/console/ModelsPanel.tsx');

  it('writes the cell through the typed client and confirms it with a toast', () => {
    expect(panel).toContain('await setModelGrant(row.id, { tier, allowed })');
    expect(panel).toContain("title: result.allowed ? 'Tier allowed' : 'Tier blocked'");
    expect(panel).toContain('await updateModel(row.id, { enabled })');
    expect(panel).toContain("title: saved.enabled ? 'Model enabled' : 'Model disabled'");
    // Both writes re-read the catalog, which is what makes the toggle survive a refresh.
    expect(panel).toMatch(/const refreshAll = useCallback\(\(\) => \{[\s\S]{0,80}?refresh\(\)/);
    expect((panel.match(/refreshAll\(\);/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // ... and the refresh drops the local overlay, so the server is the authority.
    expect(panel).toMatch(
      /useEffect\(\(\) => \{\s*setEnabledOverrides\(\{\}\);\s*setGrantOverrides\(\{\}\);/,
    );
  });

  it('rolls a rejected write back to the value the catalog holds', () => {
    expect(panel).toContain('withoutGrantOverride(current, row.id, tier)');
    expect(panel).toContain("title: 'Grant not saved'");
    expect(panel).toContain("title: 'Model not updated'");
    // The failed switch stops pending even on the failure path.
    expect(panel).toContain('withoutKey(current, key)');
    expect(panel).toContain('withoutKey(current, row.id)');
  });

  it('wires the sync button to the client and reports what failed', () => {
    expect(panel).toContain('sync.run(() => syncModels())');
    expect(panel).toContain('describeSyncResult(result)');
    expect(panel).toContain('loading={sync.pending}');
    expect(panel).toContain('Sync from upstream');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 3/4: who may see the two new screens                            */
/* -------------------------------------------------------------------------- */

const ADMIN_ACCOUNT = account({
  id: 'user-admin',
  username: 'admin',
  role: 'admin',
  tier: 'premium',
});

describe('acceptance 3: /console/models never blanks out for a non-administrator', () => {
  it('renders the read-only model list for a signed-in member (A4 member panels)', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: account() },
      <ModelsPanel />,
    );
    // The route is `requiresAuth` since C-SHELL, so a member gets the models their plan
    // unlocks (`GET /api/me/models`) instead of the administrator mask.
    expect(html).toContain('Models you can call');
    expect(html).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    // Not a blank page and not a half-loaded matrix.
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain('Loading the model catalog');
    expect(html).not.toContain('Sync from upstream');
    // The list still names the reason a refused model answers with.
    expect(html).toContain('403');
  });

  it('asks a guest to sign in instead of showing the matrix', () => {
    const html = renderWithProviders(
      { status: 'guest', registrationEnabled: true },
      <ModelsPanel />,
    );
    expect(html).toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    expect(html).toContain('Sign in');
    expect(html).not.toContain('Sync from upstream');
  });

  it('mounts the matrix and its two actions for an administrator', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: ADMIN_ACCOUNT },
      <ModelsPanel />,
    );
    expect(html).toContain('Model authorization');
    expect(html).toContain('Sync from upstream');
    expect(html).toContain('Add model');
    expect(html).toContain('Rows are models, columns are tiers.');
    expect(html).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
  });

  it('decides the identity before the querying sub-panel is even created', () => {
    const panel = read('components/console/ModelsPanel.tsx');
    // The guard runs before any querying component: a member goes to the me-scope list,
    // a guest to the sign-in notice, and only an administrator reaches `ModelsAdminPanel`.
    expect(panel).toMatch(
      /if \(!auth\.isAdmin\) \{\s*if \(auth\.user !== null\) return <MeModelsPanel \/>;/,
    );
    expect(panel).toMatch(/return \(\s*<ModelsAccessNotice/);
    // C-AUTH-CONTEXT: identity comes from the context, not from a probe of its own.
    expect(panel).not.toContain('fetchAuthState');
    expect(panel).not.toContain('/api/auth/session');
    // C-CLIENT-API: one HTTP client for the whole console.
    expect(panel).not.toMatch(/\bfetch\(/);
  });
});

describe('acceptance 3: the rail entries follow the role and the sign-in state', () => {
  it('shows Models to everyone who may mount it (member and administrator)', () => {
    const guest = renderWithProviders({ status: 'guest', registrationEnabled: true }, <Sidebar />);
    const member = renderWithProviders(
      { status: 'authenticated', user: account() },
      <Sidebar />,
    );
    const admin = renderWithProviders(
      { status: 'authenticated', user: ADMIN_ACCOUNT },
      <Sidebar />,
    );
    // C-SHELL: /console/models is `requiresAuth`, so a signed-in member may enter it.
    expect(guest).not.toContain('href="/console/models"');
    expect(member).toContain('href="/console/models"');
    expect(admin).toContain('href="/console/models"');
    expect(admin).toContain('Models');
  });

  it('shows My credentials to every signed-in account and to no guest', () => {
    const guest = renderWithProviders({ status: 'guest', registrationEnabled: true }, <Sidebar />);
    const member = renderWithProviders(
      { status: 'authenticated', user: account() },
      <Sidebar />,
    );
    expect(guest).not.toContain('href="/console/my-keys"');
    expect(member).toContain('href="/console/my-keys"');
    expect(member).toContain('My credentials');
  });
});

describe('acceptance 4: the credential page is the account\u2019s own', () => {
  it('gives a guest the sign-in mask and no way to create a key', () => {
    const html = renderWithProviders(
      { status: 'guest', registrationEnabled: true },
      <MyKeysPanel />,
    );
    expect(html).toContain(en(GUEST_MASK_TITLE_KEY));
    expect(html).not.toContain('Create credential');
    expect(html).not.toContain('Issued credentials');
  });

  it('gives a member the list, the create action and the tier badge', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: account({ tier: 'premium' }) },
      <MyKeysPanel />,
    );
    expect(html).toContain('Create credential');
    expect(html).toContain('Issued credentials');
    expect(html).toContain('Premium tier');
    // No DOM means no effect run on the server, so the first paint is the loading block;
    // the columns the acceptance line names are asserted where they are declared.
    expect(html).toContain('Loading your credentials');
    const panel = read('components/console/MyKeysPanel.tsx');
    for (const column of ['Name', 'Prefix', 'Created', 'Last used']) {
      expect(panel, `the credential table lost its ${column} column`).toContain(
        `<TableHead>${column}</TableHead>`,
      );
    }
  });

  it('gates the panel before the querying sub-panel, on the shared client', () => {
    const panel = read('components/console/MyKeysPanel.tsx');
    expect(panel).toMatch(/if \(auth\.user === null\) \{\s*return <GuestMask/);
    expect(panel).toContain('useAdminQuery(listMyKeys');
    expect(panel).not.toMatch(/\bfetch\(/);
    expect(panel).toContain("from '@/components/console/api'");
  });
});

describe('acceptance 3/4: the shell itself decides what a member may mount', () => {
  it('opens /console/models for a member and renders the read-only list', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: account() },
      <AuthGuard>
        <ModelsPanel />
      </AuthGuard>,
    );
    // A4/C-SHELL: the route is open to a signed-in member, who sees the models their plan
    // unlocks instead of the administrator mask.
    expect(html).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    expect(html).toContain('Models you can call');
    expect(html).not.toContain('Sync from upstream');
    expect(html).not.toContain('role="switch"');
    // The rail is rendered around the page, so the member can reach the route.
    expect(html).toContain('Console sections');
    expect(html).toContain('href="/console/models"');
  });

  it('opens /console/my-keys for a member, which is the one self-service surface', () => {
    const html = renderWithProviders(
      { status: 'authenticated', user: account() },
      <AuthGuard>
        <MyKeysPanel />
      </AuthGuard>,
    );
    expect(html).toContain('Your client keys');
    expect(html).not.toContain(en(ADMIN_REQUIRED_TITLE_KEY));
    expect(html).toContain('href="/console/my-keys"');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 5: the plan column and the two account dialogs                  */
/* -------------------------------------------------------------------------- */

describe('acceptance 5: UsersPanel offers the plan and shows it at once', () => {
  it('renders one badge per plan, labelled the way the dialogs label it', () => {
    const html = renderToStaticMarkup(
      <UsersTable
        rows={[
          account({ tier: 'basic' }),
          account({ id: 'u2', username: 'two', tier: 'standard' }),
          account({ id: 'u3', username: 'three', tier: 'premium' }),
        ]}
        currentUserId={null}
        onEdit={() => undefined}
        onResetPassword={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(html).toContain('>Tier<');
    for (const label of ['>Basic<', '>Standard<', '>Premium<']) {
      expect(html).toContain(label);
    }
  });

  it('lets both dialogs set the plan and says what the plan decides', () => {
    const copy = read('components/console/users/user-copy.ts');
    expect(copy).toContain('The tier decides which models');

    // Creating an account still picks the plan from a select ...
    const createDialog = read('components/console/users/CreateUserDialog.tsx');
    expect(createDialog).toContain('options={TIER_OPTIONS}');
    expect(createDialog).toContain('TIER_HINT');
    expect(createDialog).toContain('error={errors.tier}');
    expect(createDialog).toContain('values.tier');

    // ... while editing shows it read-only: the tier is a projection of the subscription, so
    // the way to change it is the "Manage subscription" button on the same dialog.
    const editDialog = read('components/console/users/EditUserDialog.tsx');
    expect(editDialog).not.toContain('options={TIER_OPTIONS}');
    expect(editDialog).toContain('<TierReadout');
    expect(editDialog).toContain('values.tier');
    expect(editDialog).toContain('onManageSubscription');

    const options = read('components/console/users/user-copy.ts');
    expect(options).toContain('export const TIER_OPTIONS');
    expect(options).toContain('...USER_TIERS.map');
  });

  it('reloads the list after a save, so the row shows the new plan immediately', () => {
    const panel = read('components/console/UsersPanel.tsx');
    expect(panel).toMatch(/handleSaved = useCallback\([\s\S]{0,120}?refresh\(\);/);
    expect(panel).toMatch(/handleCreated = useCallback\([\s\S]{0,160}?refresh\(\);/);
    // The filter bar reads the same plan vocabulary (C-TIER list filter).
    expect(panel).toContain('ariaLabel="Filter by tier"');
  });
});

/* -------------------------------------------------------------------------- */
/* Acceptance 6: design system, tailwind tokens, both themes, no new packages  */
/* -------------------------------------------------------------------------- */

const MODELS_DIR = 'components/console/models';

/** Every source file the two new screens are made of, enumerated rather than sampled. */
function tierSurfaceFiles(): string[] {
  const models = readdirSync(join(SRC, MODELS_DIR))
    .filter((entry) => entry.endsWith('.ts') || entry.endsWith('.tsx'))
    .map((entry) => `${MODELS_DIR}/${entry}`);
  return [
    'components/console/ModelsPanel.tsx',
    'components/console/MyKeysPanel.tsx',
    'app/console/models/page.tsx',
    'app/console/my-keys/page.tsx',
    ...models,
  ];
}

/** Tailwind's stock palette: reachable, but it is not this project's palette. */
const STOCK_PALETTE =
  '(gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|' +
  'teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}';
const COLOUR_UTILITY =
  '(bg|text|border|ring|fill|stroke|divide|outline|from|to|via|shadow|decoration|caret|accent)';

describe('acceptance 6: the new screens are painted with the shared design system', () => {
  const files = tierSurfaceFiles();

  it('covers the whole surface, not a sample of it', () => {
    for (const file of [
      'components/console/ModelsPanel.tsx',
      'components/console/models/ModelMatrixTable.tsx',
      'components/console/models/AddModelDialog.tsx',
      'components/console/models/ModelsAccessNotice.tsx',
      'components/console/MyKeysPanel.tsx',
      'app/console/models/page.tsx',
      'app/console/my-keys/page.tsx',
    ]) {
      expect(files, `${file} is not covered by the token audit`).toContain(file);
    }
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it('the stock-palette guard can actually fail (no vacuous regex)', () => {
    const pattern = new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`);
    expect('rounded-md border border-border bg-surface text-muted').not.toMatch(pattern);
    expect('bg-[color:var(--danger-soft)] text-[11px]').not.toMatch(pattern);
    expect('bg-red-500').toMatch(pattern);
    expect('hover:text-gray-400').toMatch(pattern);
  });

  it('never uses a stock colour, a raw value, an inline colour or a theme branch', () => {
    const palette = new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`, 'g');
    for (const file of files) {
      const source = read(file);
      const hits = source.match(palette) ?? [];
      expect(hits, `${file} uses the stock palette: ${hits.join(', ')}`).toEqual([]);
      expect(source, `${file} contains a hex colour`).not.toMatch(/#[0-9a-fA-F]{6}\b/);
      expect(source, `${file} contains rgb()/hsl()`).not.toMatch(/\b(rgba?|hsla?)\(/);
      expect(source, `${file} sets a colour inline`).not.toMatch(
        /style=\{\{[^}]*(color|background)/,
      );
      // The tokens already carry the theme, so a `dark:` override only half-works.
      expect(source, `${file} uses a dark: override`).not.toMatch(/\bdark:[a-z]/);
      expect(source, `${file} uses a light: override`).not.toMatch(/\blight:[a-z]/);
    }
  });

  it('paints the soft backgrounds with tokens defined in BOTH themes', () => {
    const globals = read('app/globals.css');
    const used = new Set<string>();
    for (const file of files) {
      for (const match of read(file).matchAll(/var\((--[a-z0-9-]+)\)/g)) {
        if (match[1]) used.add(match[1]);
      }
    }
    const soft = [...used].filter((name) => name.endsWith('-soft'));
    // The panels do use the soft backgrounds, so the check below is not vacuous.
    expect(soft.length).toBeGreaterThan(0);
    const darkBlock = globals.slice(globals.indexOf(':root'), globals.indexOf('html.light'));
    const lightBlock = globals.slice(globals.indexOf('html.light'));
    for (const token of soft) {
      expect(darkBlock, `${token} is missing from the dark palette`).toContain(token);
      expect(lightBlock, `${token} is missing from the light palette`).toContain(token);
    }
  });

  it('builds the screens from the kit instead of a second component library', () => {
    const matrix = read('components/console/models/ModelMatrixTable.tsx');
    expect(matrix).toContain("from '@/components/ui/Table'");
    expect(matrix).toContain("from '@/components/ui/Switch'");
    expect(matrix).toContain("from '@/components/ui/Badge'");
    expect(matrix).not.toMatch(/<table\b/);
    expect(matrix).not.toMatch(/<input\b/);

    const addDialog = read('components/console/models/AddModelDialog.tsx');
    expect(addDialog).toContain("from '@/components/ui/Modal'");
    expect(addDialog).not.toMatch(/fixed inset-0/);

    const myKeys = read('components/console/MyKeysPanel.tsx');
    for (const kit of ['CopyButton', 'ConfirmDialog', 'Table', 'LoadingBlock', 'Toast']) {
      expect(myKeys, `MyKeysPanel does not reuse ${kit}`).toContain(kit);
    }
    expect(myKeys).not.toMatch(/<table\b/);
    expect(myKeys).not.toMatch(/fixed inset-0/);
  });

  it('adds no dependency to ship the two screens', () => {
    const manifest = JSON.parse(read('../package.json')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies).sort()).toEqual([
      'clsx',
      'lucide-react',
      'next',
      'react',
      'react-dom',
      'tailwind-merge',
    ]);
  });
});
