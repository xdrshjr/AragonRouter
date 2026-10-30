import { beforeEach, describe, expect, it } from 'vitest';
import { findModelByModelId, isModelAllowedForTier, setTierGrant } from '@/lib/model-catalog';
import {
  ModelRouteValidationError,
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  ROUTE_TARGETS_MAX,
  createRoute,
  deleteRoute,
  findRouteByPublicModelId,
  getRoute,
  listEnabledRoutes,
  listRouteTargetStates,
  listRoutes,
  normalizePublicModelId,
  normalizeSystemPrompt,
  recordRouteFailure,
  requireRouteProtocol,
  updateRoute,
} from '@/lib/model-routes';
import { queryAll, queryOne } from '@/lib/db';
import type { ModelRouteInput, RouteTargetInput } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';
import { ROUTE_NOW, makeAnthropicProvider, makeOpenaiProvider, target } from './route-fixtures';

/**
 * C-ROUTE-CORE: CRUD, validation and the `models` catalog hand-off.
 *
 * Every rule the work package promises is pinned here: unique (case-insensitive) public
 * model name, 1..16 targets, weight 1..100, 1..5 attempts, an 8000-character prompt
 * ceiling, `provider='route'` catalog rows that let `model_tier_grants` gate a route, and
 * a full pool replacement that leaves no orphan target behind.
 */

beforeEach(() => {
  prepareTestEnv();
});

function upstreamTargets(count: number): RouteTargetInput[] {
  const provider = makeAnthropicProvider();
  return Array.from({ length: count }, (_unused, index) => target(provider, `model-${index}`));
}

describe('route CRUD: creation', () => {
  it('applies the documented defaults', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'claude-pool', targets: [target(provider, 'claude-3-5-sonnet')] },
      ROUTE_NOW,
    );

    expect(route.publicModelId).toBe('claude-pool');
    expect(route.displayName).toBe('claude-pool');
    expect(route.description).toBeNull();
    expect(route.systemPrompt).toBeNull();
    expect(route.strategy).toBe('failover');
    expect(route.enabled).toBe(true);
    expect(route.maxAttempts).toBe(2);
    expect(route.createdAt).toBe(ROUTE_NOW);
    expect(route.updatedAt).toBe(ROUTE_NOW);
    expect(route.targets).toHaveLength(1);
    expect(route.targets[0]).toMatchObject({
      providerId: provider.id,
      providerName: provider.name,
      protocol: 'anthropic',
      upstreamModelId: 'claude-3-5-sonnet',
      weight: 1,
      enabled: true,
      position: 0,
    });
  });

  it('keeps the explicit fields and the pool order', () => {
    const anthropic = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'smart-pool',
        displayName: 'Smart Pool',
        description: '  primary and backup  ',
        systemPrompt: 'You are terse.\nAnswer in one line.',
        strategy: 'round-robin',
        enabled: false,
        maxAttempts: 4,
        targets: [
          target(anthropic, 'claude-3-opus', { weight: 100 }),
          target(anthropic, 'claude-3-haiku', { weight: 1, enabled: false }),
        ],
      },
      ROUTE_NOW,
    );

    expect(route.displayName).toBe('Smart Pool');
    expect(route.description).toBe('primary and backup');
    expect(route.systemPrompt).toBe('You are terse.\nAnswer in one line.');
    expect(route.strategy).toBe('round-robin');
    expect(route.enabled).toBe(false);
    expect(route.maxAttempts).toBe(4);
    expect(route.targets.map((entry) => entry.position)).toEqual([0, 1]);
    expect(route.targets.map((entry) => entry.weight)).toEqual([100, 1]);
    expect(route.targets.map((entry) => entry.enabled)).toEqual([true, false]);
  });

  it('requires a public model id and at least one target', () => {
    expect(() => createRoute({} as ModelRouteInput, ROUTE_NOW)).toThrow(ModelRouteValidationError);
    expect(() =>
      createRoute({ publicModelId: 'no-targets', targets: [] }, ROUTE_NOW),
    ).toThrow(/at least one target/);
    expect(() =>
      createRoute({ publicModelId: 'no-array', targets: 'nope' } as unknown as ModelRouteInput),
    ).toThrow(/must be an array/);
    expect(listRoutes()).toHaveLength(0);
  });

  it('rejects a public model id that is already taken, ignoring case', () => {
    const provider = makeAnthropicProvider();
    const pool = [target(provider, 'claude-3')];
    createRoute({ publicModelId: 'Shared-Pool', targets: pool }, ROUTE_NOW);

    expect(() =>
      createRoute({ publicModelId: 'shared-pool', targets: pool }, ROUTE_NOW),
    ).toThrow(ModelRouteValidationError);
    expect(() =>
      createRoute({ publicModelId: 'SHARED-POOL', targets: pool }, ROUTE_NOW),
    ).toThrow(ModelRouteValidationError);
    expect(listRoutes()).toHaveLength(1);
    // The stored spelling is the one the client must send.
    expect(findRouteByPublicModelId('Shared-Pool')?.publicModelId).toBe('Shared-Pool');
  });

  it(`accepts exactly ${ROUTE_TARGETS_MAX} targets and rejects one more`, () => {
    const full = createRoute(
      { publicModelId: 'full-pool', targets: upstreamTargets(ROUTE_TARGETS_MAX) },
      ROUTE_NOW,
    );
    expect(full.targets).toHaveLength(ROUTE_TARGETS_MAX);
    expect(() =>
      createRoute(
        { publicModelId: 'overflow-pool', targets: upstreamTargets(ROUTE_TARGETS_MAX + 1) },
        ROUTE_NOW,
      ),
    ).toThrow(/at most 16 targets/);
  });

  it('validates the target weight range', () => {
    const provider = makeAnthropicProvider();
    const withWeight = (weight: unknown) =>
      createRoute(
        {
          publicModelId: `weight-${String(weight)}`,
          targets: [
            { providerId: provider.id, upstreamModelId: 'claude-3', weight } as RouteTargetInput,
          ],
        },
        ROUTE_NOW,
      );

    expect(withWeight(1).targets[0]?.weight).toBe(1);
    expect(withWeight(100).targets[0]?.weight).toBe(100);
    expect(withWeight('42').targets[0]?.weight).toBe(42);
    for (const invalid of [0, 101, 1.5, -3, true, {}]) {
      expect(() => withWeight(invalid)).toThrow(ModelRouteValidationError);
    }
  });

  it('validates the attempt budget', () => {
    const provider = makeAnthropicProvider();
    const withAttempts = (maxAttempts: unknown) =>
      createRoute(
        {
          publicModelId: `attempts-${String(maxAttempts)}`,
          maxAttempts: maxAttempts as number,
          targets: [target(provider, 'claude-3')],
        },
        ROUTE_NOW,
      );

    expect(withAttempts(1).maxAttempts).toBe(1);
    expect(withAttempts(5).maxAttempts).toBe(5);
    expect(withAttempts('3').maxAttempts).toBe(3);
    // `null`/`undefined` mean "keep the default", not "zero attempts".
    expect(withAttempts(null).maxAttempts).toBe(2);
    for (const invalid of [0, 6, 2.5, 'many', true]) {
      expect(() => withAttempts(invalid)).toThrow(ModelRouteValidationError);
    }
  });

  it('caps the system prompt at 8000 characters and clears it when blank', () => {
    const provider = makeAnthropicProvider();
    const build = (systemPrompt: unknown, publicModelId: string) =>
      createRoute(
        {
          publicModelId,
          systemPrompt: systemPrompt as string,
          targets: [target(provider, 'claude-3')],
        },
        ROUTE_NOW,
      );

    const maxed = build('x'.repeat(ROUTE_SYSTEM_PROMPT_MAX_LENGTH), 'prompt-max');
    expect(maxed.systemPrompt).toHaveLength(ROUTE_SYSTEM_PROMPT_MAX_LENGTH);
    expect(() =>
      build('x'.repeat(ROUTE_SYSTEM_PROMPT_MAX_LENGTH + 1), 'prompt-overflow'),
    ).toThrow(/at most 8000 characters/);
    expect(build('   ', 'prompt-blank').systemPrompt).toBeNull();
    expect(build('', 'prompt-empty').systemPrompt).toBeNull();
    expect(build(null, 'prompt-null').systemPrompt).toBeNull();
  });

  it('rejects an unknown provider and a duplicated target', () => {
    const provider = makeAnthropicProvider();
    expect(() =>
      createRoute(
        {
          publicModelId: 'ghost-provider',
          targets: [{ providerId: 'no-such-provider', upstreamModelId: 'claude-3' }],
        },
        ROUTE_NOW,
      ),
    ).toThrow(/unknown provider/);

    expect(() =>
      createRoute(
        {
          publicModelId: 'dup-target',
          targets: [target(provider, 'claude-3'), target(provider, 'claude-3')],
        },
        ROUTE_NOW,
      ),
    ).toThrow(/duplicates/);
    expect(getRoute('ghost-provider')).toBeNull();
  });
});

describe('route CRUD: catalog hand-off (tier gating)', () => {
  it('upserts the catalog row as provider=route with the display name as note', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'gated-pool',
        displayName: 'Gated Pool',
        targets: [target(provider, 'claude-3')],
      },
      ROUTE_NOW,
    );

    const entry = findModelByModelId('gated-pool');
    expect(entry).not.toBeNull();
    expect(entry?.provider).toBe('route');
    expect(entry?.note).toBe('Gated Pool');
    expect(entry?.enabled).toBe(true);
    // A brand new catalog entry is open to every tier, exactly like a synced model.
    expect(entry?.grants).toEqual({ basic: true, standard: true, premium: true });
    expect(isModelAllowedForTier('basic', route.publicModelId)).toBe(true);
  });

  it('lets the grant matrix gate a route without touching the route row', () => {
    const provider = makeAnthropicProvider();
    createRoute(
      { publicModelId: 'closed-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    setTierGrant('closed-pool', 'basic', false);

    expect(isModelAllowedForTier('basic', 'closed-pool')).toBe(false);
    expect(isModelAllowedForTier('premium', 'closed-pool')).toBe(true);
    // Gating happens in the catalog; the route itself stays configured.
    expect(findRouteByPublicModelId('closed-pool')).not.toBeNull();
  });

  it('follows a display-name change into the catalog note', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'renamed-pool',
        displayName: 'Before',
        targets: [target(provider, 'claude-3')],
      },
      ROUTE_NOW,
    );
    updateRoute(route.id, { displayName: 'After' }, ROUTE_NOW + 1);
    expect(findModelByModelId('renamed-pool')?.note).toBe('After');
    expect(findModelByModelId('renamed-pool')?.provider).toBe('route');
  });

  it('disables the catalog row on delete and keeps the tier grants', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'retired-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    setTierGrant('retired-pool', 'standard', false);

    expect(deleteRoute(route.id)).toBe(true);

    const entry = findModelByModelId('retired-pool');
    expect(entry?.enabled).toBe(false);
    expect(entry?.grants).toEqual({ basic: true, standard: false, premium: true });
    expect(getRoute(route.id)).toBeNull();
  });

  it('re-enables the catalog row when the same public model comes back', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'returning-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    deleteRoute(route.id);
    expect(findModelByModelId('returning-pool')?.enabled).toBe(false);

    createRoute(
      { publicModelId: 'returning-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW + 5,
    );
    expect(findModelByModelId('returning-pool')?.enabled).toBe(true);
  });
});

describe('route CRUD: updates and pool replacement', () => {
  it('replaces the pool as a whole and leaves no orphan target rows', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'replaced-pool',
        targets: [target(provider, 'claude-3'), target(provider, 'claude-3-haiku')],
      },
      ROUTE_NOW,
    );
    const updated = updateRoute(
      route.id,
      { targets: [target(provider, 'claude-3-opus', { weight: 9 })] },
      ROUTE_NOW + 1,
    );

    expect(updated?.targets).toHaveLength(1);
    expect(updated?.targets[0]?.upstreamModelId).toBe('claude-3-opus');
    expect(updated?.targets[0]?.weight).toBe(9);
    expect(updated?.targets[0]?.position).toBe(0);

    const rows = queryAll<{ upstream_model_id: string }>(
      'SELECT upstream_model_id FROM model_route_targets WHERE route_id = ?',
      [route.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.upstream_model_id).toBe('claude-3-opus');
    // Nothing anywhere else in the table points at the dropped targets.
    const orphans = queryAll<{ target_id: string }>(
      'SELECT target_id FROM model_route_state WHERE route_id = ?',
      [route.id],
    );
    expect(orphans).toHaveLength(0);
  });

  it('keeps the row id (and the health) of a target that survives a save', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'stable-pool',
        targets: [target(provider, 'claude-3'), target(provider, 'claude-3-haiku')],
      },
      ROUTE_NOW,
    );
    const firstTargetId = route.targets[0]?.id ?? '';
    recordRouteFailure(route.id, firstTargetId, ROUTE_NOW);

    const updated = updateRoute(
      route.id,
      {
        displayName: 'Stable Pool',
        targets: [target(provider, 'claude-3'), target(provider, 'claude-3-haiku')],
      },
      ROUTE_NOW + 1,
    );

    expect(updated?.targets.map((entry) => entry.id)).toEqual(
      route.targets.map((entry) => entry.id),
    );
    expect(listRouteTargetStates(route.id, ROUTE_NOW + 1)[0]?.consecutiveFailures).toBe(1);
  });

  it('never changes the public model id', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'immutable-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );

    // The console resends the object it loaded: repeating the value is allowed.
    expect(
      updateRoute(route.id, { publicModelId: 'immutable-pool' }, ROUTE_NOW + 1),
    ).not.toBeNull();
    expect(() =>
      updateRoute(route.id, { publicModelId: 'renamed-pool' }, ROUTE_NOW + 1),
    ).toThrow(/cannot be changed/);
    expect(getRoute(route.id)?.publicModelId).toBe('immutable-pool');
  });

  it('clears the description and the prompt with null', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'clearable-pool',
        description: 'temporary',
        systemPrompt: 'be nice',
        targets: [target(provider, 'claude-3')],
      },
      ROUTE_NOW,
    );
    const cleared = updateRoute(route.id, { description: null, systemPrompt: null }, ROUTE_NOW + 1);
    expect(cleared?.description).toBeNull();
    expect(cleared?.systemPrompt).toBeNull();
  });

  it('validates a replacement pool with the same rules as creation', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'guarded-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    expect(() => updateRoute(route.id, { targets: [] }, ROUTE_NOW + 1)).toThrow(
      /at least one target/,
    );
    expect(() =>
      updateRoute(
        route.id,
        { targets: [target(provider, 'claude-3', { weight: 500 })] },
        ROUTE_NOW + 1,
      ),
    ).toThrow(/weight must be an integer/);
    expect(() => updateRoute(route.id, { strategy: 'random' as never }, ROUTE_NOW + 1)).toThrow(
      /strategy must be one of/,
    );
    // A rejected update leaves the stored route untouched.
    expect(getRoute(route.id)?.targets).toHaveLength(1);
    expect(getRoute(route.id)?.targets[0]?.weight).toBe(1);
  });

  it('accepts the DTO it returned, so a console can PATCH back what it loaded', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = createRoute(
      {
        publicModelId: 'roundtrip-pool',
        displayName: 'Roundtrip',
        systemPrompt: 'be brief',
        strategy: 'weighted',
        targets: [
          target(anthropic, 'claude-3', { weight: 3 }),
          target(openai, 'gpt-4o', { weight: 1 }),
        ],
      },
      ROUTE_NOW,
    );

    // The console loads the DTO and sends the whole thing back: ids, positions and the
    // provider snapshot travel along and must be ignored rather than rejected.
    const payload = {
      publicModelId: route.publicModelId,
      displayName: route.displayName,
      description: route.description,
      systemPrompt: route.systemPrompt,
      strategy: route.strategy,
      enabled: route.enabled,
      maxAttempts: route.maxAttempts,
      targets: route.targets,
      createdAt: route.createdAt,
      updatedAt: route.updatedAt,
    } as unknown as ModelRouteInput;

    const saved = updateRoute(route.id, payload, ROUTE_NOW + 1);
    expect(saved?.updatedAt).toBe(ROUTE_NOW + 1);
    expect(saved?.targets.map((entry) => entry.id)).toEqual(route.targets.map((entry) => entry.id));
    expect(saved?.targets.map((entry) => entry.position)).toEqual([0, 1]);
    expect(saved?.targets.map((entry) => entry.weight)).toEqual([3, 1]);
    expect(saved?.strategy).toBe('weighted');
    expect(saved?.systemPrompt).toBe('be brief');
  });

  it('returns null / false for an unknown route and keeps the table unchanged', () => {
    expect(updateRoute('missing', { displayName: 'x' }, ROUTE_NOW)).toBeNull();
    expect(deleteRoute('missing')).toBe(false);
    expect(getRoute('missing')).toBeNull();
  });
});

describe('route CRUD: reads', () => {
  it('resolves a route by row id and by public model id', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'lookup-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    expect(getRoute(route.id)?.publicModelId).toBe('lookup-pool');
    expect(getRoute('lookup-pool')?.id).toBe(route.id);
    expect(getRoute(42)).toBeNull();
    expect(getRoute('')).toBeNull();
  });

  it('hides a disabled route from the gateway lookup but not from the console', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'switchable-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    expect(findRouteByPublicModelId('switchable-pool')?.id).toBe(route.id);

    updateRoute(route.id, { enabled: false }, ROUTE_NOW + 1);
    expect(findRouteByPublicModelId('switchable-pool')).toBeNull();
    expect(findRouteByPublicModelId('switchable-pool', { includeDisabled: true })?.id).toBe(
      route.id,
    );
    expect(getRoute(route.id)?.enabled).toBe(false);
    expect(listRoutes()).toHaveLength(1);
    expect(listEnabledRoutes()).toHaveLength(0);
  });

  it('lists routes newest first and can filter to the enabled ones', () => {
    const provider = makeAnthropicProvider();
    createRoute({ publicModelId: 'pool-a', targets: [target(provider, 'm-a')] }, ROUTE_NOW);
    createRoute({ publicModelId: 'pool-b', targets: [target(provider, 'm-b')] }, ROUTE_NOW + 10);
    const third = createRoute(
      { publicModelId: 'pool-c', enabled: false, targets: [target(provider, 'm-c')] },
      ROUTE_NOW + 20,
    );

    expect(listRoutes().map((route) => route.publicModelId)).toEqual([
      'pool-c',
      'pool-b',
      'pool-a',
    ]);
    expect(listEnabledRoutes().map((route) => route.publicModelId)).toEqual(['pool-b', 'pool-a']);
    expect(third.enabled).toBe(false);
  });

  it('reports the protocol of a mixed pool per target', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = createRoute(
      {
        publicModelId: 'mixed-pool',
        targets: [target(anthropic, 'claude-3'), target(openai, 'gpt-4o')],
      },
      ROUTE_NOW,
    );
    expect(route.targets.map((entry) => entry.protocol)).toEqual(['anthropic', 'openai']);
    expect(queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM model_route_targets')?.count)
      .toBe(2);
  });
});

describe('route validation: exported helpers', () => {
  it('normalizes the public model id', () => {
    expect(normalizePublicModelId('  claude-pool  ')).toBe('claude-pool');
    expect(normalizePublicModelId('with\u0000control')).toBe('withcontrol');
    expect(() => normalizePublicModelId('   ')).toThrow(/must not be empty/);
    expect(() => normalizePublicModelId(7)).toThrow(/must be a string/);
    expect(() => normalizePublicModelId('x'.repeat(201))).toThrow(/at most 200/);
  });

  it('normalizes the system prompt and keeps newlines', () => {
    expect(normalizeSystemPrompt('  a\n b \n')).toBe('a\n b');
    expect(normalizeSystemPrompt('')).toBeNull();
    expect(normalizeSystemPrompt(null)).toBeNull();
    expect(normalizeSystemPrompt(undefined)).toBeNull();
    expect(() => normalizeSystemPrompt(12)).toThrow(/string or null/);
  });

  it('guards the inbound protocol', () => {
    expect(requireRouteProtocol('anthropic')).toBe('anthropic');
    expect(requireRouteProtocol('openai')).toBe('openai');
    expect(() => requireRouteProtocol('grpc')).toThrow(ModelRouteValidationError);
  });

  it('throws a named error the API layer can map to 400', () => {
    try {
      createRoute({} as ModelRouteInput, ROUTE_NOW);
    } catch (error) {
      expect(error).toBeInstanceOf(ModelRouteValidationError);
      expect((error as Error).name).toBe('ModelRouteValidationError');
      return;
    }
    throw new Error('expected createRoute to reject an empty body');
  });
});
