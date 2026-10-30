/**
 * WP route-console-ui: the editor's rules and the payloads it builds.
 *
 * Acceptance covered here:
 *   - the editor validates locally with the *same* limits the kernel enforces (display
 *     name, description, upstream model id, weight 1..100, attempts 1..5, pool 1..16) and
 *     the system prompt against the backend's 8000-character ceiling;
 *   - the pool operations (add, remove, move, patch) are immutable and keep the order that
 *     becomes `position` on the server;
 *   - a duplicate `(provider, upstream model)` pair is refused before the round trip;
 *   - the update payload cannot carry a `publicModelId`, so the immutable name cannot even
 *     be expressed by the console;
 *   - a blank description/prompt is sent as `null` (the documented "clear it" value).
 */

import { describe, expect, it } from 'vitest';

import type { ModelRoutePublic } from '@/components/console/types';
import {
  addTargetRow,
  buildCreateRouteInput,
  buildUpdateRouteInput,
  createEmptyRouteForm,
  defaultProviderId,
  emptyRouteFormErrors,
  findDuplicateTargetKey,
  hasRouteFormErrors,
  moveTargetRow,
  nextTargetKey,
  parseInteger,
  patchRouteForm,
  patchTargetRow,
  removeTargetRow,
  routeToFormValues,
  toRouteTargetInputs,
  toRoutingStrategy,
  validateMaxAttempts,
  validateRouteForm,
  validateWeight,
  type RouteFormValues,
} from '@/components/console/routes/route-form';

function storedRoute(overrides: Partial<ModelRoutePublic> = {}): ModelRoutePublic {
  return {
    id: 'route-1',
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    description: 'Short answers',
    systemPrompt: 'Be brief.',
    strategy: 'weighted',
    enabled: true,
    maxAttempts: 3,
    targets: [
      {
        id: 'target-1',
        providerId: 'provider-1',
        providerName: 'Primary',
        protocol: 'anthropic',
        upstreamModelId: 'claude-sonnet-4-20250514',
        weight: 3,
        enabled: true,
        position: 0,
      },
      {
        id: 'target-2',
        providerId: 'provider-2',
        providerName: 'Backup',
        protocol: 'anthropic',
        upstreamModelId: 'claude-haiku',
        weight: 1,
        enabled: false,
        position: 1,
      },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

/** A valid create form, then the caller's overrides. */
function createForm(overrides: Partial<RouteFormValues> = {}): RouteFormValues {
  const base = createEmptyRouteForm('provider-1');
  const [row] = base.targets;
  if (!row) throw new Error('the empty form must start with one target row');
  return {
    ...base,
    publicModelId: 'aragon-fast',
    displayName: 'Fast chat',
    targets: [{ ...row, upstreamModelId: 'claude-sonnet-4-20250514' }],
    ...overrides,
  };
}

describe('loading a stored route into the editor', () => {
  it('keeps the pool order, weights and switches', () => {
    const form = routeToFormValues(storedRoute());
    expect(form.publicModelId).toBe('aragon-fast');
    expect(form.displayName).toBe('Fast chat');
    expect(form.strategy).toBe('weighted');
    expect(form.maxAttempts).toBe('3');
    expect(form.targets.map((row) => row.upstreamModelId)).toEqual([
      'claude-sonnet-4-20250514',
      'claude-haiku',
    ]);
    expect(form.targets.map((row) => row.weight)).toEqual(['3', '1']);
    expect(form.targets.map((row) => row.enabled)).toEqual([true, false]);
  });

  it('renders a null description/prompt as an empty field, not the text null', () => {
    const form = routeToFormValues(storedRoute({ description: null, systemPrompt: null }));
    expect(form.description).toBe('');
    expect(form.systemPrompt).toBe('');
  });

  it('gives every row its own stable key', () => {
    const first = nextTargetKey();
    const second = nextTargetKey();
    expect(first).not.toBe(second);
    const form = routeToFormValues(storedRoute());
    expect(new Set(form.targets.map((row) => row.key)).size).toBe(2);
  });
});

describe('local validation mirrors the server rules', () => {
  it('accepts a valid form in both modes', () => {
    expect(hasRouteFormErrors(validateRouteForm(createForm(), 'create'))).toBe(false);
    expect(hasRouteFormErrors(validateRouteForm(createForm(), 'edit'))).toBe(false);
  });

  it('requires the public model name only when creating', () => {
    const form = createForm({ publicModelId: '   ' });
    expect(validateRouteForm(form, 'create').publicModelId).toContain('required');
    expect(validateRouteForm(form, 'edit').publicModelId).toBeNull();
  });

  it('refuses an over-long public model name at the kernel limit (200)', () => {
    const form = createForm({ publicModelId: 'm'.repeat(201) });
    expect(validateRouteForm(form, 'create').publicModelId).toContain('200');
  });

  it('requires a display name and caps it at the kernel limit (120)', () => {
    expect(validateRouteForm(createForm({ displayName: ' ' }), 'edit').displayName).toContain(
      'required',
    );
    expect(
      validateRouteForm(createForm({ displayName: 'd'.repeat(121) }), 'edit').displayName,
    ).toContain('120');
  });

  it('caps the description at 2000 characters', () => {
    expect(
      validateRouteForm(createForm({ description: 'd'.repeat(2001) }), 'edit').description,
    ).toContain('2000');
    expect(
      validateRouteForm(createForm({ description: 'd'.repeat(2000) }), 'edit').description,
    ).toBeNull();
  });

  it('caps the system prompt at the backend ceiling measured the backend way', () => {
    const atLimit = createForm({ systemPrompt: 'p'.repeat(8000) });
    expect(validateRouteForm(atLimit, 'edit').systemPrompt).toBeNull();
    const overLimit = createForm({ systemPrompt: 'p'.repeat(8001) });
    expect(validateRouteForm(overLimit, 'edit').systemPrompt).toContain('8000');
    // Padding is trimmed away, so it cannot push a legal prompt over the ceiling.
    const padded = createForm({ systemPrompt: `  ${'p'.repeat(8000)}  ` });
    expect(validateRouteForm(padded, 'edit').systemPrompt).toBeNull();
  });

  it('accepts only an integer failure budget inside 1..5', () => {
    expect(validateMaxAttempts('1')).toBeNull();
    expect(validateMaxAttempts('5')).toBeNull();
    expect(validateMaxAttempts('0')).toContain('between 1 and 5');
    expect(validateMaxAttempts('6')).toContain('between 1 and 5');
    expect(validateMaxAttempts('2.5')).not.toBeNull();
    expect(validateMaxAttempts('two')).not.toBeNull();
    expect(parseInteger('')).toBeNull();
    expect(parseInteger('12')).toBe(12);
  });

  it('accepts only an integer weight inside 1..100', () => {
    expect(validateWeight('1')).toBeNull();
    expect(validateWeight('100')).toBeNull();
    expect(validateWeight('0')).toContain('between 1 and 100');
    expect(validateWeight('101')).toContain('between 1 and 100');
  });

  it('refuses an empty pool and an empty target row', () => {
    const emptyPool = validateRouteForm(createForm({ targets: [] }), 'edit');
    expect(emptyPool.pool).toContain('at least one target');
    const blankRow = createForm();
    const [row] = blankRow.targets;
    if (!row) throw new Error('unreachable');
    const errors = validateRouteForm(
      { ...blankRow, targets: [{ ...row, upstreamModelId: ' ' }] },
      'edit',
    );
    expect(errors.targets[row.key]?.upstreamModelId).toContain('required');
  });

  it('refuses a provider-less row', () => {
    const form = createForm();
    const [row] = form.targets;
    if (!row) throw new Error('unreachable');
    const errors = validateRouteForm({ ...form, targets: [{ ...row, providerId: '' }] }, 'edit');
    expect(errors.targets[row.key]?.providerId).toContain('provider');
    expect(hasRouteFormErrors(errors)).toBe(true);
  });

  it('reports a repeated (provider, model) pair on the later row only', () => {
    const form = createForm();
    const [row] = form.targets;
    if (!row) throw new Error('unreachable');
    const duplicated: RouteFormValues = {
      ...form,
      targets: [row, { ...row, key: 'second-row' }],
    };
    expect(findDuplicateTargetKey(duplicated.targets)).toBe('second-row');
    const errors = validateRouteForm(duplicated, 'edit');
    expect(errors.targets[row.key]?.upstreamModelId).toBeNull();
    expect(errors.targets['second-row']?.upstreamModelId).toContain('already in the pool');
  });

  it('lets a duplicate pass when one of the pair is still blank', () => {
    const row = createEmptyRouteForm('provider-1').targets[0];
    if (!row) throw new Error('unreachable');
    expect(
      findDuplicateTargetKey([
        { ...row, key: 'a', upstreamModelId: '' },
        { ...row, key: 'b', upstreamModelId: '' },
      ]),
    ).toBeNull();
  });
});

describe('the pool editor operations are immutable and order-preserving', () => {
  const base = createForm();

  it('appends a row that starts on the pinned provider', () => {
    const next = addTargetRow(base, 'provider-2');
    expect(next.targets).toHaveLength(2);
    expect(next.targets[1]?.providerId).toBe('provider-2');
    expect(base.targets).toHaveLength(1);
  });

  it('never removes the last row', () => {
    const only = base.targets[0];
    if (!only) throw new Error('unreachable');
    expect(removeTargetRow(base, only.key).targets).toHaveLength(1);
  });

  it('removes a row when another one remains', () => {
    const two = addTargetRow(base, 'provider-2');
    const first = two.targets[0];
    if (!first) throw new Error('unreachable');
    const next = removeTargetRow(two, first.key);
    expect(next.targets).toHaveLength(1);
    expect(next.targets[0]?.providerId).toBe('provider-2');
  });

  it('moves a row up and down without leaving the bounds', () => {
    const two = addTargetRow(base, 'provider-2');
    const secondKey = two.targets[1]?.key;
    if (!secondKey) throw new Error('unreachable');
    const moved = moveTargetRow(two, secondKey, -1);
    expect(moved.targets[0]?.providerId).toBe('provider-2');
    // Moving the first row further up is a no-op, not a wrap-around.
    expect(moveTargetRow(moved, secondKey, -1).targets[0]?.providerId).toBe('provider-2');
    // Same at the bottom.
    const last = moved.targets[1]?.key;
    if (!last) throw new Error('unreachable');
    expect(moveTargetRow(moved, last, 1).targets[1]?.providerId).toBe('provider-1');
  });

  it('patches one row and one scalar field without touching the rest', () => {
    const row = base.targets[0];
    if (!row) throw new Error('unreachable');
    const patched = patchTargetRow(base, row.key, { weight: '7', enabled: false });
    expect(patched.targets[0]).toMatchObject({ weight: '7', enabled: false });
    expect(base.targets[0]?.weight).toBe('1');
    const scalar = patchRouteForm(base, { strategy: 'round-robin', enabled: false });
    expect(scalar.strategy).toBe('round-robin');
    expect(scalar.enabled).toBe(false);
    expect(scalar.targets).toBe(base.targets);
  });

  it('picks a default provider of the wanted protocol when one exists', () => {
    const providers = [
      { id: 'p-openai', protocol: 'openai' },
      { id: 'p-anthropic', protocol: 'anthropic' },
    ];
    expect(defaultProviderId(providers, 'anthropic')).toBe('p-anthropic');
    expect(defaultProviderId(providers, 'unknown')).toBe('p-openai');
    expect(defaultProviderId([], 'anthropic')).toBe('');
  });

  it('falls back to the default strategy for an unknown value', () => {
    expect(toRoutingStrategy('weighted')).toBe('weighted');
    expect(toRoutingStrategy('nonsense')).toBe('failover');
  });
});

describe('payloads', () => {
  it('builds a create payload with the pool in editor order', () => {
    const base = createForm({ description: '  ', systemPrompt: 'Be brief.' });
    const form = addTargetRow(base, 'provider-2');
    const payload = buildCreateRouteInput(form);
    expect(payload.publicModelId).toBe('aragon-fast');
    expect(payload.description).toBeNull();
    expect(payload.systemPrompt).toBe('Be brief.');
    expect(payload.maxAttempts).toBe(2);
    expect(payload.targets.map((target) => target.providerId)).toEqual([
      'provider-1',
      'provider-2',
    ]);
  });

  it('never sends a publicModelId on update (the name is immutable)', () => {
    const payload = buildUpdateRouteInput(createForm());
    expect('publicModelId' in payload).toBe(false);
    expect(JSON.stringify(payload)).not.toContain('publicModelId');
  });

  it('sends a cleared prompt as null so the relay stops injecting it', () => {
    const payload = buildUpdateRouteInput(createForm({ systemPrompt: '   ' }));
    expect(payload.systemPrompt).toBeNull();
  });

  it('clamps a weight into the accepted range instead of sending nonsense', () => {
    const form = createForm();
    const [row] = form.targets;
    if (!row) throw new Error('unreachable');
    const rows = [
      { ...row, key: 'a', weight: '0' },
      { ...row, key: 'b', weight: '999', upstreamModelId: 'other' },
      { ...row, key: 'c', weight: 'x', upstreamModelId: 'third' },
    ];
    expect(toRouteTargetInputs(rows).map((target) => target.weight)).toEqual([1, 100, 1]);
  });

  it('carries the per-target switch through to the wire', () => {
    const form = createForm();
    const [row] = form.targets;
    if (!row) throw new Error('unreachable');
    expect(toRouteTargetInputs([{ ...row, enabled: false }])[0]?.enabled).toBe(false);
  });

  it('trims the text it sends so the server stores what the operator saw', () => {
    const payload = buildCreateRouteInput(
      createForm({ publicModelId: '  aragon-fast  ', displayName: '  Fast chat  ' }),
    );
    expect(payload.publicModelId).toBe('aragon-fast');
    expect(payload.displayName).toBe('Fast chat');
  });

  it('starts every field clean', () => {
    const errors = emptyRouteFormErrors();
    expect(hasRouteFormErrors(errors)).toBe(false);
    expect(hasRouteFormErrors({ ...errors, pool: 'oops' })).toBe(true);
  });
});
