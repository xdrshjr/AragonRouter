import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '@/lib/db';
import { findModelByModelId, isModelAllowedForTier, setTierGrant } from '@/lib/model-catalog';
import { listRoutes } from '@/lib/model-routes';
import type { ModelRoutePublic } from '@/lib/types';
import { adminHeaders, prepareTestEnv, readJson } from '../test-helpers';
import {
  at,
  callCreate,
  callDelete,
  callGet,
  callList,
  callPatch,
  makeProvider,
  makeRoute,
  routeBody,
} from './route-api-fixtures';

interface DataBody<T> {
  data: T;
}

interface ErrorBody {
  error: { message: string };
}

/**
 * C-ADMIN-ROUTE-API CRUD: envelopes, status codes, validation boundaries, the
 * "targets replace the pool as a whole" semantics and the `models` catalog hand-off.
 *
 * Every case drives the real handler; the fixtures create providers through
 * `createProvider`, so a target in these tests points at a provider row the kernel really
 * accepts.
 */
describe('model route API: collection and item endpoints', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('lists routes in the documented envelope with the shared headers', async () => {
    const provider = makeProvider('anthropic', 'list-provider');
    makeRoute(routeBody(provider, 'route-listed'));

    const response = await callList(adminHeaders());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await readJson<DataBody<ModelRoutePublic[]>>(response);
    // Exactly `{data}`: no `nextCursor`, no extra top-level key.
    expect(Object.keys(body)).toEqual(['data']);
    expect(body.data.map((route) => route.publicModelId)).toEqual(['route-listed']);
    expect(at(body.data, 0).targets.map((target) => target.position)).toEqual([0]);
  });

  it('orders the list by updatedAt DESC and breaks ties by id DESC', async () => {
    const provider = makeProvider('anthropic', 'order-provider');
    const first = makeRoute(routeBody(provider, 'route-one'));
    const second = makeRoute(routeBody(provider, 'route-two'));
    // Both carry the same pinned clock, so only the id tie-break can decide the order.
    const tied = [first.id, second.id].sort((left, right) => (left < right ? 1 : -1));
    const initial = await readJson<DataBody<ModelRoutePublic[]>>(await callList(adminHeaders()));
    expect(initial.data.map((route) => route.id)).toEqual(tied);

    const patched = await callPatch(first.id, { displayName: 'edited' }, adminHeaders());
    expect(patched.status).toBe(200);
    const refreshed = await readJson<DataBody<ModelRoutePublic[]>>(await callList(adminHeaders()));
    // The stale edit timestamp is what the console sorts on, not the creation order.
    expect(refreshed.data.map((route) => route.id)).toEqual([first.id, second.id]);
  });

  it('creates a route with 201 and normalizes the documented fields', async () => {
    const provider = makeProvider('anthropic', 'create-provider');
    const response = await callCreate(
      {
        publicModelId: '  catalog-model  ',
        targets: [
          { providerId: provider.id, upstreamModelId: 'claude-3-5-sonnet', weight: 3 },
        ],
        systemPrompt: 'Be brief.',
      },
      adminHeaders(),
    );
    expect(response.status).toBe(201);
    const body = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(Object.keys(body)).toEqual(['data']);
    const route = body.data;
    expect(route.publicModelId).toBe('catalog-model');
    expect(route.displayName).toBe('catalog-model');
    expect(route.description).toBeNull();
    expect(route.systemPrompt).toBe('Be brief.');
    expect(route.strategy).toBe('failover');
    expect(route.enabled).toBe(true);
    expect(route.maxAttempts).toBe(2);
    expect(route.targets).toHaveLength(1);
    expect(route.targets[0]).toMatchObject({
      providerId: provider.id,
      providerName: provider.name,
      protocol: 'anthropic',
      upstreamModelId: 'claude-3-5-sonnet',
      weight: 3,
      enabled: true,
      position: 0,
    });
    expect(route.createdAt).toBeGreaterThan(0);
    expect(route.updatedAt).toBe(route.createdAt);
  });

  it('ignores unknown body fields instead of letting a caller pick the row identity', async () => {
    const provider = makeProvider('anthropic', 'smuggle-provider');
    const response = await callCreate(
      {
        ...routeBody(provider, 'route-smuggled'),
        id: 'forced-row-id',
        createdAt: 1,
        updatedAt: 2,
      },
      adminHeaders(),
    );
    expect(response.status).toBe(201);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(data.id).not.toBe('forced-row-id');
    expect(data.createdAt).toBeGreaterThan(1);
    expect(data.updatedAt).toBe(data.createdAt);
  });

  it('rejects a duplicate publicModelId case-insensitively', async () => {
    const provider = makeProvider('anthropic', 'duplicate-provider');
    const first = await callCreate(routeBody(provider, 'route-dup'), adminHeaders());
    expect(first.status).toBe(201);

    const second = await callCreate(routeBody(provider, 'ROUTE-DUP'), adminHeaders());
    expect(second.status).toBe(400);
    const body = await readJson<ErrorBody>(second);
    expect(body.error.message).toContain('already in use');
    expect(listRoutes()).toHaveLength(1);
  });

  it('reads one route by row id and by publicModelId', async () => {
    const provider = makeProvider('anthropic', 'read-provider');
    const created = makeRoute(routeBody(provider, 'route-read'));

    for (const identifier of [created.id, created.publicModelId]) {
      const response = await callGet(identifier, adminHeaders());
      expect(response.status, identifier).toBe(200);
      const body = await readJson<DataBody<ModelRoutePublic>>(response);
      expect(body.data.id).toBe(created.id);
      expect(at(body.data.targets, 0).providerName).toBe(provider.name);
    }
  });

  it('answers 404 for an identifier that matches no route', async () => {
    const response = await callGet('no-such-route', adminHeaders());
    expect(response.status).toBe(404);
    const body = await readJson<ErrorBody>(response);
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.message).toBe('route not found');
  });

  it('applies a partial update and keeps every untouched field', async () => {
    const provider = makeProvider('anthropic', 'patch-provider');
    const created = makeRoute(
      routeBody(provider, 'route-patch', {
        description: 'first draft',
        systemPrompt: 'Stay short.',
        strategy: 'round-robin',
        maxAttempts: 4,
      }),
    );

    const response = await callPatch(created.id, { displayName: 'Renamed' }, adminHeaders());
    expect(response.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(data.displayName).toBe('Renamed');
    expect(data.description).toBe('first draft');
    expect(data.systemPrompt).toBe('Stay short.');
    expect(data.strategy).toBe('round-robin');
    expect(data.maxAttempts).toBe(4);
    expect(data.publicModelId).toBe('route-patch');
    expect(data.enabled).toBe(true);
    expect(data.targets.map((target) => target.id)).toEqual(
      created.targets.map((target) => target.id),
    );
    expect(data.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);
  });

  it('clears description and systemPrompt when null is sent', async () => {
    const provider = makeProvider('anthropic', 'clear-provider');
    const created = makeRoute(
      routeBody(provider, 'route-clear', { description: 'gone', systemPrompt: 'gone too' }),
    );

    const response = await callPatch(
      created.id,
      { description: null, systemPrompt: null },
      adminHeaders(),
    );
    expect(response.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(data.description).toBeNull();
    expect(data.systemPrompt).toBeNull();
  });

  it('refuses to change publicModelId but accepts the stored value back', async () => {
    const provider = makeProvider('anthropic', 'immutable-provider');
    const created = makeRoute(routeBody(provider, 'route-fixed'));

    const rejected = await callPatch(created.id, { publicModelId: 'other-name' }, adminHeaders());
    expect(rejected.status).toBe(400);
    expect((await readJson<ErrorBody>(rejected)).error.message).toContain('cannot be changed');
    expect(at(listRoutes(), 0).publicModelId).toBe('route-fixed');

    // The console sends the object it loaded back, so the stored value must be accepted.
    const accepted = await callPatch(
      created.id,
      { publicModelId: 'route-fixed', displayName: 'Same name' },
      adminHeaders(),
    );
    expect(accepted.status).toBe(200);
  });

  it('answers 404 when patching an identifier that matches no route', async () => {
    const response = await callPatch('no-such-route', { displayName: 'x' }, adminHeaders());
    expect(response.status).toBe(404);
    expect((await readJson<ErrorBody>(response)).error.message).toBe('route not found');
  });

  it('answers 204 without a body, and stays 204 when the delete repeats', async () => {
    const provider = makeProvider('anthropic', 'delete-provider');
    const created = makeRoute(routeBody(provider, 'route-delete'));

    const first = await callDelete(created.id, adminHeaders());
    expect(first.status).toBe(204);
    expect(await first.text()).toBe('');

    // Idempotent by contract: a retry (or a second console) must not see a 404.
    const second = await callDelete(created.id, adminHeaders());
    expect(second.status).toBe(204);
    const neverExisted = await callDelete('never-existed', adminHeaders());
    expect(neverExisted.status).toBe(204);

    const gone = await callGet(created.id, adminHeaders());
    expect(gone.status).toBe(404);
  });

  it('deletes a route addressed by its publicModelId', async () => {
    const provider = makeProvider('anthropic', 'delete-by-model-provider');
    const created = makeRoute(routeBody(provider, 'route-delete-by-model'));
    const response = await callDelete(created.publicModelId, adminHeaders());
    expect(response.status).toBe(204);
    expect(listRoutes()).toHaveLength(0);
  });
});

describe('model route API: validation boundaries', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    // The 413 case lowers the shared body budget for the duration of one test only.
    delete process.env.MAX_REQUEST_BODY_BYTES;
    closeDb();
  });

  interface InvalidCase {
    name: string;
    body: unknown;
    expected: RegExp;
  }

  function invalidCreateBodies(providerId: string): InvalidCase[] {
    const target = { providerId, upstreamModelId: 'claude-3-5-sonnet' };
    const pool = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      publicModelId: 'route-invalid',
      targets: [{ ...target, ...overrides }],
    });
    return [
      { name: 'a body that is not JSON', body: 'not json at all', expected: /valid JSON/ },
      { name: 'an empty body', body: undefined, expected: /body is required/ },
      { name: 'a JSON array root', body: [1, 2], expected: /must be a JSON object/ },
      {
        name: 'a missing publicModelId',
        body: { targets: [target] },
        expected: /publicModelId must be a string/,
      },
      {
        name: 'a blank publicModelId',
        body: { publicModelId: '   ', targets: [target] },
        expected: /must not be empty/,
      },
      {
        name: 'a missing pool',
        body: { publicModelId: 'v1' },
        expected: /targets must be an array/,
      },
      {
        name: 'an empty pool',
        body: { publicModelId: 'v1', targets: [] },
        expected: /at least one target/,
      },
      {
        name: 'a pool above the cap',
        body: {
          publicModelId: 'v1',
          targets: Array.from({ length: 17 }, (_unused, index) => ({
            ...target,
            upstreamModelId: `model-${index}`,
          })),
        },
        expected: /at most 16 targets/,
      },
      {
        name: 'a weight below the floor',
        body: pool({ weight: 0 }),
        expected: /weight must be an integer between 1 and 100/,
      },
      {
        name: 'a weight above the ceiling',
        body: pool({ weight: 101 }),
        expected: /weight must be an integer between 1 and 100/,
      },
      {
        name: 'a target without an upstream model',
        body: pool({ upstreamModelId: '   ' }),
        expected: /upstreamModelId must not be empty/,
      },
      {
        name: 'a maxAttempts below the floor',
        body: { publicModelId: 'v1', targets: [target], maxAttempts: 0 },
        expected: /maxAttempts must be an integer between 1 and 5/,
      },
      {
        name: 'a maxAttempts above the ceiling',
        body: { publicModelId: 'v1', targets: [target], maxAttempts: 6 },
        expected: /maxAttempts must be an integer between 1 and 5/,
      },
      {
        name: 'an unknown strategy',
        body: { publicModelId: 'v1', targets: [target], strategy: 'magic' },
        expected: /strategy must be one of/,
      },
      {
        name: 'a non-boolean enabled',
        body: { publicModelId: 'v1', targets: [target], enabled: 'maybe' },
        expected: /enabled must be a boolean/,
      },
      {
        name: 'an unknown provider',
        body: { publicModelId: 'v1', targets: [{ providerId: 'missing', upstreamModelId: 'm' }] },
        expected: /is an unknown provider/,
      },
      {
        name: 'a duplicated target',
        body: { publicModelId: 'v1', targets: [target, target] },
        expected: /duplicates/,
      },
      {
        name: 'an oversized displayName',
        body: { publicModelId: 'v1', targets: [target], displayName: 'x'.repeat(121) },
        expected: /displayName must be at most 120 characters/,
      },
      {
        name: 'an oversized systemPrompt',
        body: { publicModelId: 'v1', targets: [target], systemPrompt: 'x'.repeat(8001) },
        expected: /systemPrompt must be at most 8000 characters/,
      },
      {
        name: 'an oversized description',
        body: { publicModelId: 'v1', targets: [target], description: 'x'.repeat(2001) },
        expected: /description must be at most 2000 characters/,
      },
    ];
  }

  it('answers 400 with a readable envelope for an unusable create body', async () => {
    const provider = makeProvider('anthropic', 'validation-provider');
    for (const invalid of invalidCreateBodies(provider.id)) {
      const response = await callCreate(invalid.body, adminHeaders());
      expect(response.status, invalid.name).toBe(400);
      const body = await readJson<ErrorBody>(response);
      expect(Object.keys(body), invalid.name).toEqual(['error']);
      expect(body.error.message, invalid.name).toMatch(invalid.expected);
    }
    // Not one rejected body may have left a route behind.
    expect(listRoutes()).toHaveLength(0);
  });

  it('answers 413 when the body exceeds the configured budget', async () => {
    process.env.MAX_REQUEST_BODY_BYTES = '64';
    const provider = makeProvider('anthropic', 'budget-provider');
    const response = await callCreate(
      {
        publicModelId: 'route-too-big',
        targets: [{ providerId: provider.id, upstreamModelId: 'x'.repeat(200) }],
      },
      adminHeaders(),
    );
    expect(response.status).toBe(413);
    expect((await readJson<ErrorBody>(response)).error.message).toMatch(/too large/);
    // The shared body budget applies here exactly as it does on every other admin route.
    expect(listRoutes()).toHaveLength(0);
  });

  it('answers 400 for an unusable patch body and keeps the stored route', async () => {
    const provider = makeProvider('anthropic', 'validation-patch-provider');
    const created = makeRoute(routeBody(provider, 'route-patch-validation'));
    for (const [body, expected] of [
      ['not json at all', /valid JSON/],
      [{ targets: [] }, /at least one target/],
      [{ strategy: 'magic' }, /strategy must be one of/],
      [{ maxAttempts: 9 }, /maxAttempts must be an integer between 1 and 5/],
      [{ targets: [{ providerId: 'missing', upstreamModelId: 'm' }] }, /unknown provider/],
    ] as const) {
      const response = await callPatch(created.id, body, adminHeaders());
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await readJson<ErrorBody>(response)).error.message).toMatch(expected);
    }
    const stored = await readJson<DataBody<ModelRoutePublic>>(
      await callGet(created.id, adminHeaders()),
    );
    expect(stored.data).toEqual(created);
  });
});

describe('model route API: targets replace the pool as a whole', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  function arrangePool(): ModelRoutePublic {
    const alpha = makeProvider('anthropic', 'pool-alpha');
    const beta = makeProvider('anthropic', 'pool-beta');
    return makeRoute({
      publicModelId: 'route-pool',
      targets: [
        { providerId: alpha.id, upstreamModelId: 'model-a' },
        { providerId: alpha.id, upstreamModelId: 'model-b' },
        { providerId: beta.id, upstreamModelId: 'model-c' },
      ],
    });
  }

  it('keeps the stored pool when targets is omitted', async () => {
    const created = arrangePool();
    const response = await callPatch(created.id, { displayName: 'still here' }, adminHeaders());
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(data.targets).toEqual(created.targets);
  });

  it('replaces every target that is not re-sent and reuses the surviving ids', async () => {
    const created = arrangePool();
    const survivor = at(created.targets, 1);
    const response = await callPatch(
      created.id,
      { targets: [{ providerId: survivor.providerId, upstreamModelId: 'model-b', weight: 7 }] },
      adminHeaders(),
    );
    expect(response.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    // The pool is exactly what was sent: two targets vanished instead of lingering.
    expect(data.targets.map((target) => target.upstreamModelId)).toEqual(['model-b']);
    expect(data.targets.map((target) => target.position)).toEqual([0]);
    // Same row id, so a cooldown/weight history would survive the edit.
    expect(at(data.targets, 0).id).toBe(survivor.id);
    expect(at(data.targets, 0).weight).toBe(7);
  });

  it('renumbers positions in the order the targets were submitted', async () => {
    const created = arrangePool();
    const first = at(created.targets, 0);
    const second = at(created.targets, 1);
    const third = at(created.targets, 2);
    const target = (source: { providerId: string; upstreamModelId: string }) => ({
      providerId: source.providerId,
      upstreamModelId: source.upstreamModelId,
    });
    const response = await callPatch(
      created.id,
      { targets: [target(third), target(first), target(second)] },
      adminHeaders(),
    );
    const { data } = await readJson<DataBody<ModelRoutePublic>>(response);
    expect(data.targets.map((entry) => entry.upstreamModelId)).toEqual([
      'model-c',
      'model-a',
      'model-b',
    ]);
    expect(data.targets.map((entry) => entry.position)).toEqual([0, 1, 2]);
    // Reordering is not a delete: every id is the one it already had.
    expect(data.targets.map((entry) => entry.id)).toEqual([third.id, first.id, second.id]);
  });

  it('refuses an empty pool and keeps the stored targets', async () => {
    const created = arrangePool();
    const response = await callPatch(created.id, { targets: [] }, adminHeaders());
    expect(response.status).toBe(400);
    expect((await readJson<ErrorBody>(response)).error.message).toMatch(/at least one target/);
    const stored = await readJson<DataBody<ModelRoutePublic>>(
      await callGet(created.id, adminHeaders()),
    );
    expect(stored.data.targets.map((target) => target.id)).toEqual(
      created.targets.map((target) => target.id),
    );
  });
});

describe('model route API: models catalog hand-off', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('upserts a catalog row with provider=route and the display name as note', async () => {
    const provider = makeProvider('anthropic', 'catalog-provider');
    const response = await callCreate(
      routeBody(provider, 'route-catalog', { displayName: 'Catalog Route' }),
      adminHeaders(),
    );
    expect(response.status).toBe(201);

    const entry = findModelByModelId('route-catalog');
    expect(entry).not.toBeNull();
    expect(entry?.provider).toBe('route');
    expect(entry?.note).toBe('Catalog Route');
    expect(entry?.enabled).toBe(true);
    // New catalog rows start with all three tiers open (C-CATALOG).
    expect(entry?.grants).toEqual({ basic: true, standard: true, premium: true });
  });

  it('keeps the catalog note in sync with the display name', async () => {
    const provider = makeProvider('anthropic', 'catalog-sync-provider');
    const created = makeRoute(routeBody(provider, 'route-catalog-sync'));
    const response = await callPatch(created.id, { displayName: 'Synced' }, adminHeaders());
    expect(response.status).toBe(200);
    expect(findModelByModelId('route-catalog-sync')?.note).toBe('Synced');
  });

  it('disables the catalog row on delete and leaves the tier grants alone', async () => {
    const provider = makeProvider('anthropic', 'catalog-delete-provider');
    const created = makeRoute(routeBody(provider, 'route-catalog-delete'));
    setTierGrant('route-catalog-delete', 'basic', false);

    const response = await callDelete(created.id, adminHeaders());
    expect(response.status).toBe(204);
    const entry = findModelByModelId('route-catalog-delete');
    // Disabled, not deleted: the row (and therefore the matrix) survives the route.
    expect(entry?.enabled).toBe(false);
    expect(isModelAllowedForTier('basic', 'route-catalog-delete')).toBe(false);
    expect(isModelAllowedForTier('standard', 'route-catalog-delete')).toBe(true);
  });

  it('re-enables the catalog row when the same public model is created again', async () => {
    const provider = makeProvider('anthropic', 'catalog-recreate-provider');
    const created = makeRoute(routeBody(provider, 'route-catalog-again'));
    setTierGrant('route-catalog-again', 'premium', false);
    await callDelete(created.id, adminHeaders());
    expect(findModelByModelId('route-catalog-again')?.enabled).toBe(false);

    const recreated = await callCreate(routeBody(provider, 'route-catalog-again'), adminHeaders());
    expect(recreated.status).toBe(201);
    expect(findModelByModelId('route-catalog-again')?.enabled).toBe(true);
    // Re-creating a route must not reopen a tier an admin closed on the previous one.
    expect(isModelAllowedForTier('premium', 'route-catalog-again')).toBe(false);
  });
});
