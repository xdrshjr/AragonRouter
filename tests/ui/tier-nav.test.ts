/**
 * C-NAV + the DOM-free decisions of the tier UI (acceptance: the rail is filtered by
 * role *and* by sign-in state, the shell opens `/console/my-keys` for a member, and the
 * catalog/account forms mirror the server rules).
 *
 * Nothing here renders: `nav.ts`, `validation.ts` and `models/model-copy.ts` hold every
 * decision worth asserting, so a failure points at the rule that broke rather than at a
 * snapshot of markup.
 */

import { describe, expect, it } from 'vitest';
import { ADMIN_REQUIRED_MESSAGE, ApiError } from '@/components/console/api';
import {
  CONSOLE_BASE_PATH,
  NAV_ITEMS,
  findNavItem,
  isNavItemVisible,
  resolveShellAccess,
  visibleNavItems,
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
const USERS_HREF = `${CONSOLE_BASE_PATH}/users`;
const MY_KEYS_HREF = `${CONSOLE_BASE_PATH}/my-keys`;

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

describe('C-NAV: the two new sections and who may see them', () => {
  it('registers Models as administrator-only and My credentials as sign-in only', () => {
    const models = NAV_ITEMS.find((item) => item.href === MODELS_HREF);
    expect(models?.label).toBe('Models');
    expect(models?.adminOnly).toBe(true);
    expect(models?.requiresAuth).toBeUndefined();
    expect(models?.exact).toBe(false);

    const myKeys = NAV_ITEMS.find((item) => item.href === MY_KEYS_HREF);
    expect(myKeys?.label).toBe('My credentials');
    expect(myKeys?.requiresAuth).toBe(true);
    expect(myKeys?.adminOnly).toBeUndefined();
    expect(myKeys?.exact).toBe(false);
  });

  it('filters the rail by role and by sign-in state', () => {
    const guest = visibleNavItems(GUEST).map((item) => item.href);
    const member = visibleNavItems(MEMBER).map((item) => item.href);
    const admin = visibleNavItems(ADMIN).map((item) => item.href);

    expect(admin).toEqual(NAV_ITEMS.map((item) => item.href));
    expect(admin).toContain(MODELS_HREF);
    expect(member).not.toContain(MODELS_HREF);
    expect(guest).not.toContain(MODELS_HREF);
    expect(member).not.toContain(USERS_HREF);
    // The self-service page is the one entry a member sees and a guest does not.
    expect(member).toContain(MY_KEYS_HREF);
    expect(guest).not.toContain(MY_KEYS_HREF);
    expect(guest).toContain(`${CONSOLE_BASE_PATH}/keys`);
  });

  it('describes visibility item by item, so one marker cannot mask the other', () => {
    const models = NAV_ITEMS.find((item) => item.href === MODELS_HREF);
    const myKeys = NAV_ITEMS.find((item) => item.href === MY_KEYS_HREF);
    const overview = NAV_ITEMS.find((item) => item.href === CONSOLE_BASE_PATH);
    if (!models || !myKeys || !overview) throw new Error('nav items are missing');

    expect(isNavItemVisible(models, ADMIN)).toBe(true);
    expect(isNavItemVisible(models, MEMBER)).toBe(false);
    expect(isNavItemVisible(myKeys, MEMBER)).toBe(true);
    expect(isNavItemVisible(myKeys, GUEST)).toBe(false);
    expect(isNavItemVisible(overview, GUEST)).toBe(true);
  });

  it('resolves the topbar title for both new routes', () => {
    expect(findNavItem(MODELS_HREF).label).toBe('Models');
    expect(findNavItem(`${MY_KEYS_HREF}/new`).label).toBe('My credentials');
  });
});

describe('C-NAV: what the shell mounts for a member', () => {
  it('asks a guest to sign in on every console route', () => {
    for (const path of [CONSOLE_BASE_PATH, MODELS_HREF, USERS_HREF, MY_KEYS_HREF]) {
      expect(resolveShellAccess(path, GUEST)).toBe('sign-in');
    }
  });

  it('opens the self-service page for a member and masks the administrator panels', () => {
    expect(resolveShellAccess(MY_KEYS_HREF, MEMBER)).toBe('open');
    // A child route of the self-service page belongs to it as well.
    expect(resolveShellAccess(`${MY_KEYS_HREF}/abc`, MEMBER)).toBe('open');
    for (const path of [CONSOLE_BASE_PATH, `${CONSOLE_BASE_PATH}/keys`, MODELS_HREF, USERS_HREF]) {
      expect(resolveShellAccess(path, MEMBER)).toBe('admin-required');
    }
  });

  it('treats an unregistered path as an administrator surface, never as self-service', () => {
    expect(resolveShellAccess(`${CONSOLE_BASE_PATH}/not-a-page`, MEMBER)).toBe('admin-required');
    expect(resolveShellAccess(null, MEMBER)).toBe('admin-required');
  });

  it('opens everything for an administrator', () => {
    expect(resolveShellAccess(MODELS_HREF, ADMIN)).toBe('open');
    expect(resolveShellAccess(`${CONSOLE_BASE_PATH}/not-a-page`, ADMIN)).toBe('open');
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
