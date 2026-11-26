/**
 * C-SHELL + the DOM-free decisions of the tier UI (acceptance: the rail and the shell
 * gate agree on one marking table, a member really enters the five pages that are
 * scoped to their own account, an `adminOnly` page stays masked, and the
 * catalog/account forms mirror the server rules).
 *
 * Nothing here renders: `nav.ts`, `validation.ts` and `models/model-copy.ts` hold every
 * decision worth asserting, so a failure points at the rule that broke rather than at a
 * snapshot of markup. The rendered shell has its own file
 * (`tests/ui/member-shell.test.tsx`).
 */

import { describe, expect, it } from 'vitest';
import { en } from './support/i18n';
import { ADMIN_REQUIRED_MESSAGE, ApiError } from '@/components/console/api';
import {
  CONSOLE_BASE_PATH,
  NAV_ITEMS,
  findNavItem,
  isNavItemVisible,
  resolveShellAccess,
  visibleNavItems,
  type NavItem,
} from '@/components/console/nav';
import type { ModelPublic } from '@/components/console/types';
import {
  EMPTY_USER_FORM,
  buildCreateModelPayload,
  buildCreateUserPayload,
  buildUpdateUserPayload,
  emptyModelFormErrors,
  hasModelFormErrors,
  hasUserEditErrors,
  hasUserFormErrors,
  validateModelForm,
  validateModelIdInput,
  validateModelNoteInput,
  validateModelProviderInput,
  validateUserEditForm,
  validateUserForm,
  validateUserTierInput,
  describeUserRuleMessage,
  userEditValuesOf,
} from '@/components/console/validation';
import {
  MODELS_FAILURE_MESSAGE,
  allowedTierCount,
  applyEnabledOverride,
  applyGrantOverrides,
  describeAllowedTiers,
  describeModelFailure,
  describeSyncResult,
  grantCellKey,
  mergeModelOverrides,
  sortGrantIndex,
  toModelError,
  withGrantOverride,
  withoutGrantOverride,
} from '@/components/console/models/model-copy';

const MODELS_HREF = `${CONSOLE_BASE_PATH}/models`;
const MEDIA_HREF = `${CONSOLE_BASE_PATH}/media`;
const CAPABILITIES_HREF = `${CONSOLE_BASE_PATH}/capabilities`;
const ROUTES_HREF = `${CONSOLE_BASE_PATH}/routes`;
const USERS_HREF = `${CONSOLE_BASE_PATH}/users`;
const MY_KEYS_HREF = `${CONSOLE_BASE_PATH}/my-keys`;
const KEYS_HREF = `${CONSOLE_BASE_PATH}/keys`;
const PROVIDERS_HREF = `${CONSOLE_BASE_PATH}/providers`;
const AIRPORTS_HREF = `${CONSOLE_BASE_PATH}/airports`;
const LOGS_HREF = `${CONSOLE_BASE_PATH}/logs`;
const SETTINGS_HREF = `${CONSOLE_BASE_PATH}/settings`;
const AGENT_HREF = `${CONSOLE_BASE_PATH}/agent`;
const INTELLIGENCE_HREF = `${CONSOLE_BASE_PATH}/intelligence`;
const BILLING_HREF = `${CONSOLE_BASE_PATH}/billing`;
const SKILLS_HREF = `${CONSOLE_BASE_PATH}/skills`;
const GRAPHS_HREF = `${CONSOLE_BASE_PATH}/graphs`;
const SUBSCRIPTIONS_HREF = `${CONSOLE_BASE_PATH}/subscriptions`;

/**
 * C-SHELL: the ten `requiresAuth` pages any signed-in account may enter.
 *
 * Counted from `NAV_ITEMS` itself rather than copied from a previous document: the graph
 * workbench (spec GW AC-GW-33) added the tenth entry, and a hard-coded number that nobody
 * re-counted is how the rail and this list drift apart.
 */
const MEMBER_HREFS = [
  CONSOLE_BASE_PATH,
  MODELS_HREF,
  MEDIA_HREF,
  AGENT_HREF,
  SKILLS_HREF,
  GRAPHS_HREF,
  LOGS_HREF,
  MY_KEYS_HREF,
  BILLING_HREF,
  SETTINGS_HREF,
];

/** C-SHELL: the eight `adminOnly` pages that manage the whole instance. */
const ADMIN_ONLY_HREFS = [
  KEYS_HREF,
  PROVIDERS_HREF,
  AIRPORTS_HREF,
  ROUTES_HREF,
  CAPABILITIES_HREF,
  INTELLIGENCE_HREF,
  USERS_HREF,
  SUBSCRIPTIONS_HREF,
];

/** The nav entry for `href`, or a loud failure (a missing entry is the bug). */
function navItem(href: string): NavItem {
  const item = NAV_ITEMS.find((candidate) => candidate.href === href);
  if (!item) throw new Error(`nav item ${href} is missing`);
  return item;
}

const GUEST = { isAdmin: false, isAuthenticated: false };
const MEMBER = { isAdmin: false, isAuthenticated: true };
const ADMIN = { isAdmin: true, isAuthenticated: true };

function model(overrides: Partial<ModelPublic> = {}): ModelPublic {
  return {
    id: 'model-row-1',
    modelId: 'claude-sonnet-4',
    provider: 'Anthropic',
    note: null,
    enabled: true,
    createdAt: '2025-01-02T03:04:05.000Z',
    grants: { basic: true, standard: true, premium: true },
    ...overrides,
  };
}

describe('C-SHELL: the marking table decides who may see and enter a page', () => {
  it('marks the eight member surfaces as requiresAuth', () => {
    for (const href of MEMBER_HREFS) {
      const item = navItem(href);
      expect(item.requiresAuth, href).toBe(true);
      expect(item.adminOnly, href).toBeUndefined();
      // `/console` is the only exact-match entry (it must not stay active on children).
      expect(item.exact, href).toBe(href === CONSOLE_BASE_PATH);
    }
  });

  it('marks the eight instance-wide surfaces as adminOnly', () => {
    for (const href of ADMIN_ONLY_HREFS) {
      const item = navItem(href);
      expect(item.adminOnly, href).toBe(true);
      expect(item.requiresAuth, href).toBeUndefined();
      expect(item.exact, href).toBe(false);
    }
  });

  it('gives every entry exactly one access marker', () => {
    expect(NAV_ITEMS).toHaveLength(20);
    for (const item of NAV_ITEMS) {
      const markers = [item.adminOnly === true, item.requiresAuth === true, item.public === true];
      expect(markers.filter(Boolean), item.href).toHaveLength(1);
    }
    expect([...MEMBER_HREFS, ...ADMIN_ONLY_HREFS, '/console/install', '/console/docs'].sort()).toEqual(
      NAV_ITEMS.map((item) => item.href).sort(),
    );
  });

  it('filters the rail by role and by sign-in state', () => {
    const guest = visibleNavItems(GUEST).map((item) => item.href);
    const member = visibleNavItems(MEMBER).map((item) => item.href);
    const admin = visibleNavItems(ADMIN).map((item) => item.href);

    expect(admin).toEqual(NAV_ITEMS.map((item) => item.href));
    // A member sees the nine requiresAuth pages and the public reference ...
    expect(member).toEqual([...MEMBER_HREFS.slice(0, -1), '/console/install', '/console/docs', SETTINGS_HREF]);
    expect(member).toContain(SKILLS_HREF);
    expect(member).toContain(GRAPHS_HREF);
    expect(member).toContain(MEDIA_HREF);
    expect(member).toContain(CONSOLE_BASE_PATH);
    expect(member).toContain(LOGS_HREF);
    expect(member).toContain(MODELS_HREF);
    expect(member).toContain(SETTINGS_HREF);
    expect(member).toContain(MY_KEYS_HREF);
    expect(member).toContain(BILLING_HREF);
    // ... and none of the instance-wide ones.
    expect(member).not.toContain(SUBSCRIPTIONS_HREF);
    expect(member).not.toContain(KEYS_HREF);
    expect(member).not.toContain(PROVIDERS_HREF);
    expect(member).not.toContain(USERS_HREF);
    expect(member).not.toContain(CAPABILITIES_HREF);
    // A guest can enter the public reference; account and administration pages still
    // require a session and stay out of the rail.
    expect(guest).toEqual(['/console/install', '/console/docs']);
  });

  it('describes visibility item by item, so one marker cannot mask the other', () => {
    const models = navItem(MODELS_HREF);
    const myKeys = navItem(MY_KEYS_HREF);
    const overview = navItem(CONSOLE_BASE_PATH);
    const users = navItem(USERS_HREF);
    const keys = navItem(KEYS_HREF);

    // requiresAuth: the account itself, so a member is a legitimate visitor.
    expect(isNavItemVisible(overview, MEMBER)).toBe(true);
    expect(isNavItemVisible(models, MEMBER)).toBe(true);
    expect(isNavItemVisible(myKeys, MEMBER)).toBe(true);
    // adminOnly: the whole instance, so the role is required.
    expect(isNavItemVisible(users, MEMBER)).toBe(false);
    expect(isNavItemVisible(keys, MEMBER)).toBe(false);
    expect(isNavItemVisible(models, ADMIN)).toBe(true);
    expect(isNavItemVisible(users, ADMIN)).toBe(true);
    // A guest never satisfies either marker.
    expect(isNavItemVisible(myKeys, GUEST)).toBe(false);
    expect(isNavItemVisible(overview, GUEST)).toBe(false);
    expect(isNavItemVisible(keys, GUEST)).toBe(false);
  });

  it('resolves the topbar title for every member and admin route', () => {
    expect(en(findNavItem(MODELS_HREF).labelKey)).toBe('Models');
    expect(en(findNavItem(`${MY_KEYS_HREF}/new`).labelKey)).toBe('My credentials');
    expect(en(findNavItem(LOGS_HREF).labelKey)).toBe('Logs');
    expect(en(findNavItem(SETTINGS_HREF).labelKey)).toBe('Settings');
    expect(en(findNavItem(USERS_HREF).labelKey)).toBe('Users');
  });
});

describe('C-SHELL: what the shell mounts for each role', () => {
  it('asks a guest to sign in on every console route', () => {
    const paths = [
      CONSOLE_BASE_PATH,
      MODELS_HREF,
      USERS_HREF,
      KEYS_HREF,
      MY_KEYS_HREF,
      `${CONSOLE_BASE_PATH}/not-a-page`,
      null,
    ];
    for (const path of paths) {
      expect(resolveShellAccess(path, GUEST), String(path)).toBe('sign-in');
    }
  });

  it('opens the five member pages for a member', () => {
    for (const path of MEMBER_HREFS) {
      expect(resolveShellAccess(path, MEMBER), path).toBe('open');
    }
  });

  it('opens a child route as the page it belongs to', () => {
    // A child of a member page is that page: same marker, same answer.
    expect(resolveShellAccess(`${MY_KEYS_HREF}/abc`, MEMBER)).toBe('open');
    expect(resolveShellAccess(`${LOGS_HREF}/2025-01-02`, MEMBER)).toBe('open');
    expect(resolveShellAccess(`${CONSOLE_BASE_PATH}/`, MEMBER)).toBe('open');
    // ... and a child of an administrator page stays closed.
    expect(resolveShellAccess(`${USERS_HREF}/new`, MEMBER)).toBe('admin-required');
    expect(resolveShellAccess(`${KEYS_HREF}/ar-1`, MEMBER)).toBe('admin-required');
  });

  it('masks the instance-wide pages and unregistered paths for a member', () => {
    for (const path of ADMIN_ONLY_HREFS) {
      expect(resolveShellAccess(path, MEMBER), path).toBe('admin-required');
    }
    expect(resolveShellAccess(`${CONSOLE_BASE_PATH}/not-a-page`, MEMBER)).toBe('admin-required');
    expect(resolveShellAccess(null, MEMBER)).toBe('admin-required');
    expect(resolveShellAccess(undefined, MEMBER)).toBe('admin-required');
  });

  it('opens everything for an administrator', () => {
    for (const path of NAV_ITEMS.map((item) => item.href)) {
      expect(resolveShellAccess(path, ADMIN), path).toBe('open');
    }
    expect(resolveShellAccess(`${CONSOLE_BASE_PATH}/not-a-page`, ADMIN)).toBe('open');
    expect(resolveShellAccess(null, ADMIN)).toBe('open');
  });

  it('gives the rail and the shell gate the same answer for a member', () => {
    const rail = visibleNavItems(MEMBER).map((item) => item.href);
    for (const item of NAV_ITEMS) {
      const mounted = resolveShellAccess(item.href, MEMBER) === 'open';
      expect(mounted, item.href).toBe(rail.includes(item.href));
    }
  });
});

describe('the catalog form mirrors normalizeModelId', () => {
  it('accepts a normal model name and trims it into the payload', () => {
    expect(validateModelIdInput('  claude-sonnet-4  ')).toBeNull();
    expect(validateModelIdInput('')).toContain('Enter the model name');
    expect(validateModelIdInput(42)).toContain('Enter the model name');
    expect(validateModelIdInput('x'.repeat(200))).toBeNull();
    expect(validateModelIdInput('x'.repeat(201))).toContain('at most 200');
    expect(validateModelIdInput('bad\u0000name')).toContain('not allowed');
  });

  it('treats provider and note as optional but bounded', () => {
    expect(validateModelProviderInput('')).toBeNull();
    expect(validateModelProviderInput(undefined)).toBeNull();
    expect(validateModelProviderInput('p'.repeat(65))).toContain('at most 64');
    expect(validateModelProviderInput('p\u0007')).toContain('not allowed');
    expect(validateModelNoteInput('')).toBeNull();
    expect(validateModelNoteInput('n'.repeat(201))).toContain('at most 200');
  });

  it('omits blank optional fields instead of sending empty strings', () => {
    expect(buildCreateModelPayload({ modelId: '  m-1 ', provider: '  ', note: '' })).toEqual({
      modelId: 'm-1',
    });
    expect(
      buildCreateModelPayload({ modelId: 'm-2', provider: ' OpenAI ', note: ' cheap ' }),
    ).toEqual({ modelId: 'm-2', provider: 'OpenAI', note: 'cheap' });
  });

  it('reports every field of the form at once', () => {
    const errors = validateModelForm({ modelId: '', provider: 'p'.repeat(80), note: '' });
    expect(hasModelFormErrors(errors)).toBe(true);
    expect(errors.modelId).not.toBeNull();
    expect(errors.provider).not.toBeNull();
    expect(errors.note).toBeNull();
    expect(hasModelFormErrors(emptyModelFormErrors())).toBe(false);
  });

  it('never sends a grant, so a new model cannot be created closed', () => {
    const payload = buildCreateModelPayload({ modelId: 'm-3', provider: '', note: '' });
    expect(Object.keys(payload)).toEqual(['modelId']);
  });
});

describe('C-TIER: the account forms carry the plan', () => {
  it('accepts exactly the three published plans', () => {
    for (const tier of ['basic', 'standard', 'premium']) {
      expect(validateUserTierInput(tier)).toBeNull();
    }
    expect(validateUserTierInput('gold')).toContain('basic, standard, premium');
    expect(validateUserTierInput(null)).toContain('basic, standard, premium');
    expect(validateUserTierInput(undefined)).toContain('basic, standard, premium');
  });

  it('validates the plan in both dialogs', () => {
    const create = validateUserForm({ ...EMPTY_USER_FORM, tier: 'gold' as never });
    expect(hasUserFormErrors(create)).toBe(true);
    const edit = validateUserEditForm({
      displayName: 'Ada',
      role: 'member',
      status: 'active',
      tier: 'gold' as never,
    });
    expect(hasUserEditErrors(edit)).toBe(true);
  });

  it('sends the plan on create and on update', () => {
    expect(
      buildCreateUserPayload({ ...EMPTY_USER_FORM, username: 'ada', tier: 'premium' }),
    ).toMatchObject({ username: 'ada', tier: 'premium' });
    expect(
      buildUpdateUserPayload({
        displayName: '',
        role: 'member',
        status: 'active',
        tier: 'standard',
      }),
    ).toEqual({ displayName: null, role: 'member', status: 'active', tier: 'standard' });
  });

  it('reads an unknown stored plan as basic instead of rendering undefined', () => {
    const row = {
      id: 'u1',
      username: 'ada',
      displayName: null,
      role: 'member' as const,
      status: 'active' as const,
      tier: 'gold' as never,
      createdAt: '2025-01-02T03:04:05.000Z',
      updatedAt: '2025-01-02T03:04:05.000Z',
      lastLoginAt: null,
    };
    expect(userEditValuesOf(row).tier).toBe('basic');
  });

  it('translates the store refusal for an unknown plan', () => {
    expect(describeUserRuleMessage('tier must be one of basic, standard, premium')).toBe(
      'Choose one of basic, standard or premium.',
    );
  });
});

describe('the matrix overlay keeps a confirmed write on screen', () => {
  it('overlays only the cells that were written', () => {
    const row = model({ grants: { basic: true, standard: true, premium: false } });
    expect(allowedTierCount(row)).toBe(2);
    expect(describeAllowedTiers(row)).toBe('2 of 3 tiers');
    expect(grantCellKey(row.id, 'basic')).toBe('model-row-1:basic');
  });

  it('applies a confirmed grant and leaves the other tiers alone', () => {
    const row = model();
    const overrides = withGrantOverride({}, row.id, 'premium', false);
    const merged = applyGrantOverrides(row, overrides);
    expect(merged.grants).toEqual({ basic: true, standard: true, premium: false });
    // The fetched row is untouched (no mutation, so React sees a new object).
    expect(row.grants.premium).toBe(true);
  });

  it('merges the enabled flag and the grants together, per row', () => {
    const first = model({ id: 'a' });
    const second = model({ id: 'b', enabled: true });
    const rows = mergeModelOverrides(
      [first, second],
      { a: false },
      { b: { standard: false } },
    );
    expect(rows[0]?.enabled).toBe(false);
    expect(rows[0]?.grants.basic).toBe(true);
    expect(rows[1]?.enabled).toBe(true);
    expect(rows[1]?.grants.standard).toBe(false);
    expect(applyEnabledOverride(second, { b: true })).toBe(second);
  });

  it('rolls a rejected cell back to the fetched value', () => {
    const row = model();
    const applied = withGrantOverride({}, row.id, 'standard', false);
    expect(applyGrantOverrides(row, applied).grants.standard).toBe(false);
    const rolledBack = withoutGrantOverride(applied, row.id, 'standard');
    expect(rolledBack).toEqual({});
    expect(applyGrantOverrides(row, rolledBack).grants.standard).toBe(true);
    // Dropping a cell that was never written is a no-op, not a new object.
    expect(withoutGrantOverride({}, row.id, 'basic')).toEqual({});
  });

  it('reads the grant index in the documented order and de-duplicates it', () => {
    const index = sortGrantIndex({ basic: ['b', 'a', 'a'], standard: [], premium: ['c'] });
    expect(index).toEqual({ basic: ['a', 'b'], standard: [], premium: ['c'] });
  });
});

describe('operator copy for catalog failures and a sync report', () => {
  it('translates a 403 into the administrator sentence', () => {
    expect(describeModelFailure(new ApiError('forbidden', 403))).toBe(ADMIN_REQUIRED_MESSAGE);
    expect(describeModelFailure(new ApiError('modelId must not be empty', 400))).toBe(
      'modelId must not be empty',
    );
    expect(describeModelFailure(new Error('boom'))).toBe('boom');
  });

  it('wraps anything unknown into an ApiError with the list fallback', () => {
    expect(toModelError(undefined)).toBeInstanceOf(ApiError);
    expect(toModelError(undefined).message).toBe(MODELS_FAILURE_MESSAGE);
    const known = new ApiError('nope', 400);
    expect(toModelError(known)).toBe(known);
  });

  it('reports a clean sync as success and a partial one as a warning', () => {
    expect(describeSyncResult({ added: 2, updated: 1, failedProviders: [] })).toEqual({
      tone: 'success',
      title: 'Catalog synced',
      description: '2 added, 1 refreshed.',
    });
    const partial = describeSyncResult({ added: 0, updated: 3, failedProviders: ['Broken'] });
    expect(partial.tone).toBe('warning');
    expect(partial.description).toContain('Broken');
    expect(partial.description).toContain('grants were left untouched');
  });
});
