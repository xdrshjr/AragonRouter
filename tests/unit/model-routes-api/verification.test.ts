import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RoutePreviewPayload } from '@/app/api/admin/model-routes/_shared';
import { closeDb } from '@/lib/db';
import { findModelByModelId } from '@/lib/model-catalog';
import { getRoute, listRoutes } from '@/lib/model-routes';
import type { ModelRoutePublic } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import {
  at,
  callCreate,
  callDelete,
  callGet,
  callList,
  callPatch,
  callPreview,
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
 * Second-pass verification of C-ADMIN-ROUTE-API.
 *
 * The sibling suites pin the contract itself (endpoints, envelopes, guard matrix, dry-run
 * non-effects, credential hygiene, catalog hand-off). This file covers the seams those
 * suites leave implicit, because each one is a way the surface can be *individually* correct
 * while being *combined* into something wrong:
 *
 *  - the guard must resolve the actor before any identifier or query parameter is looked
 *    at, otherwise 401/403 would double as an existence oracle;
 *  - one upstream model must be reusable by several routes (spec: 同一个上游模型可以被
 *    多条 Route 复用), and deleting one route must not disturb the other;
 *  - a pool may not carry two entries for the same `(providerId, upstreamModelId)` - on
 *    create *and* on the replacement path - and a rejected replacement changes nothing;
 *  - a blank `systemPrompt` is "do not touch the body", so it must survive normalization as
 *    `null` and be echoed that way by the preview, on create and on clear;
 *  - a validation error must quote the submitted value, never the stored route.
 */
describe('model route API verification: the guard answers before any lookup', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * Identifier-based answers are 401/403, never 404: a caller without a session must not
   * be able to tell a real route id from an invented one by probing the status code.
   */
  it('answers 401 rather than 404 for an unknown identifier when nobody is signed in', async () => {
    const provider = makeProvider('anthropic', 'oracle-provider');
    const created = makeRoute(routeBody(provider, 'route-oracle'));
    const responses = [
      ['get', await callGet('definitely-not-a-route', {})],
      ['patch', await callPatch('definitely-not-a-route', { displayName: 'x' }, {})],
      ['preview', await callPreview('definitely-not-a-route', {})],
      // A real identifier must answer exactly the same way as an invented one.
      ['get real', await callGet(created.id, {})],
      ['preview real', await callPreview(created.id, {})],
    ] as const;
    for (const [label, response] of responses) {
      expect(response.status, label).toBe(401);
      expect(await readJson(response), label).toEqual({ error: { message: 'unauthorized' } });
    }
  });

  /**
   * The query string is parsed by the handler, i.e. after `withAdmin`. A member sending a
   * malformed `?protocol=` must therefore get 403 instead of a 400 that would confirm the
   * identifier and leak the accepted protocol vocabulary to a non-admin.
   */
  it('answers 403 for a member even when the preview query is invalid', async () => {
    const provider = makeProvider('anthropic', 'member-order-provider');
    const created = makeRoute(routeBody(provider, 'route-member-order'));
    const headers = memberHeaders(createMemberUser('route-member-order'));

    for (const query of ['?protocol=grpc', '?protocol=openai', '']) {
      const response = await callPreview(created.id, headers, query);
      expect(response.status, query).toBe(403);
      expect(await readJson(response), query).toEqual({ error: { message: 'forbidden' } });
    }
    // An unknown identifier must not become a 404 for a member either.
    expect((await callGet('no-such-route', headers)).status).toBe(403);
  });
});

describe('model route API verification: an upstream model is reusable across routes', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * Spec: "同一个上游模型可以被多条 Route 复用". Two virtual models may point at the same
   * provider + upstream model, and each keeps its own pool, its own preview and its own
   * catalog row, so the tier matrix can gate them independently.
   */
  it('lets two routes share one upstream target and keeps them independent', async () => {
    const provider = makeProvider('anthropic', 'shared-target-provider');
    const shared = { providerId: provider.id, upstreamModelId: 'claude-3-5-sonnet' };
    const first = await callCreate(
      { publicModelId: 'route-shared-a', targets: [shared], displayName: 'Shared A' },
      adminHeaders(),
    );
    const second = await callCreate(
      {
        publicModelId: 'route-shared-b',
        targets: [{ ...shared, weight: 5 }],
        displayName: 'Shared B',
      },
      adminHeaders(),
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const firstRoute = (await readJson<DataBody<ModelRoutePublic>>(first)).data;
    const secondRoute = (await readJson<DataBody<ModelRoutePublic>>(second)).data;
    // Different rows and different target rows, one shared upstream model.
    expect(firstRoute.id).not.toBe(secondRoute.id);
    expect(at(firstRoute.targets, 0).id).not.toBe(at(secondRoute.targets, 0).id);
    expect(at(firstRoute.targets, 0).upstreamModelId).toBe(
      at(secondRoute.targets, 0).upstreamModelId,
    );
    expect(at(secondRoute.targets, 0).weight).toBe(5);

    // Both catalog rows exist independently, so a tier can be closed for one of them.
    expect(findModelByModelId('route-shared-a')?.note).toBe('Shared A');
    expect(findModelByModelId('route-shared-b')?.note).toBe('Shared B');

    // Deleting the first route must not touch the second pool or its catalog row.
    expect((await callDelete(firstRoute.id, adminHeaders())).status).toBe(204);
    const survivor = await readJson<DataBody<ModelRoutePublic>>(
      await callGet(secondRoute.id, adminHeaders()),
    );
    expect(survivor.data.targets).toEqual(secondRoute.targets);
    expect(findModelByModelId('route-shared-b')?.enabled).toBe(true);
    expect(findModelByModelId('route-shared-a')?.enabled).toBe(false);

    const preview = await readJson<DataBody<RoutePreviewPayload>>(
      await callPreview(secondRoute.id, adminHeaders()),
    );
    expect(preview.data.selected.map((entry) => entry.upstreamModelId)).toEqual([
      'claude-3-5-sonnet',
    ]);
  });
});

describe('model route API verification: one instance of an upstream model per pool', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * The replacement path validates on its own: a pool that repeats a pair is a 400 and the
   * stored pool survives untouched, so a console bug cannot silently collapse two entries.
   */
  it('rejects a replacement pool with a repeated target and keeps the stored pool', async () => {
    const provider = makeProvider('anthropic', 'dup-provider');
    const created = makeRoute({
      publicModelId: 'route-dup-pool',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-a' },
        { providerId: provider.id, upstreamModelId: 'model-b' },
      ],
    });

    const duplicated = await callPatch(
      created.id,
      {
        targets: [
          { providerId: provider.id, upstreamModelId: 'model-a' },
          { providerId: provider.id, upstreamModelId: 'model-a', weight: 4 },
        ],
      },
      adminHeaders(),
    );
    expect(duplicated.status).toBe(400);
    expect((await readJson<ErrorBody>(duplicated)).error.message).toMatch(/duplicates/);
    expect(getRoute(created.id)?.targets).toEqual(created.targets);

    // The same pair twice is only a duplicate when the provider *and* the model match:
    // two providers serving the same upstream model is a legitimate pool.
    const other = makeProvider('anthropic', 'dup-provider-two');
    const allowed = await callPatch(
      created.id,
      {
        targets: [
          { providerId: provider.id, upstreamModelId: 'model-a' },
          { providerId: other.id, upstreamModelId: 'model-a' },
        ],
      },
      adminHeaders(),
    );
    expect(allowed.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(allowed);
    expect(data.targets.map((target) => target.providerName)).toEqual([provider.name, other.name]);
  });

  /**
   * Two administrators saving the same name at the same moment: exactly one create wins,
   * the loser gets the readable 400 and the table holds one row. The kernel validates and
   * inserts synchronously inside a transaction, and the unique index is the backstop.
   */
  it('admits exactly one of two concurrent creates for the same publicModelId', async () => {
    const provider = makeProvider('anthropic', 'race-provider');
    const body = routeBody(provider, 'route-race');
    const [left, right] = await Promise.all([
      callCreate(body, adminHeaders()),
      callCreate({ ...body, displayName: 'Race loser' }, adminHeaders()),
    ]);
    const statuses = [left.status, right.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 400]);

    expect(listRoutes().map((route) => route.publicModelId)).toEqual(['route-race']);
    const rejected = left.status === 400 ? left : right;
    const message = (await readJson<ErrorBody>(rejected)).error.message;
    expect(message).toContain('already in use');
    // The loser's payload is not echoed back as a stored route.
    expect(message).not.toContain('Race loser');
  });
});

describe('model route API verification: prompt lifecycle', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * Spec: "systemPrompt 为 null 或空串时不得改动 body". A blank prompt is therefore
   * normalized to `null` at the boundary, so the relay can never inject whitespace, and the
   * preview - which exists to show the effective value - reports `null` too.
   */
  it('normalizes a blank prompt to null and previews it as null', async () => {
    const provider = makeProvider('anthropic', 'prompt-blank-provider');
    const created = await callCreate(
      routeBody(provider, 'route-prompt-blank', { systemPrompt: '   \n\t  ' }),
      adminHeaders(),
    );
    expect(created.status).toBe(201);
    expect((await readJson<DataBody<ModelRoutePublic>>(created)).data.systemPrompt).toBeNull();

    const preview = await readJson<DataBody<RoutePreviewPayload>>(
      await callPreview('route-prompt-blank', adminHeaders()),
    );
    expect(preview.data.effectiveSystemPrompt).toBeNull();
  });

  /**
   * Setting, then clearing, a prompt is one PATCH apart, and the preview must follow the
   * same edit the relay would see - including the empty-string form the console sends when
   * the textarea is emptied.
   */
  it('follows a prompt set and clear through PATCH in the preview', async () => {
    const provider = makeProvider('anthropic', 'prompt-lifecycle-provider');
    const created = makeRoute(routeBody(provider, 'route-prompt-lifecycle'));
    expect((await callPreview(created.id, adminHeaders())).status).toBe(200);

    const set = await callPatch(created.id, { systemPrompt: 'Answer in French.' }, adminHeaders());
    expect(set.status).toBe(200);
    expect(
      (await readJson<DataBody<RoutePreviewPayload>>(await callPreview(created.id, adminHeaders())))
        .data.effectiveSystemPrompt,
    ).toBe('Answer in French.');

    // An empty string is the "clear" form; `null` is the explicit one. Both end at `null`.
    const cleared = await callPatch(created.id, { systemPrompt: '' }, adminHeaders());
    expect(cleared.status).toBe(200);
    expect((await readJson<DataBody<ModelRoutePublic>>(cleared)).data.systemPrompt).toBeNull();
    expect(
      (await readJson<DataBody<RoutePreviewPayload>>(await callPreview(created.id, adminHeaders())))
        .data.effectiveSystemPrompt,
    ).toBeNull();

    // Clearing is not a target edit: the pool is untouched.
    expect(getRoute(created.id)?.targets.map((target) => target.id)).toEqual(
      created.targets.map((target) => target.id),
    );
  });
});

describe('model route API verification: updates are partial but identity is fixed', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('keeps createdAt and the row id across edits and moves the route up the list', async () => {
    const provider = makeProvider('anthropic', 'identity-provider');
    const first = makeRoute(routeBody(provider, 'route-identity-a'));
    const second = makeRoute(routeBody(provider, 'route-identity-b'));
    // Both fixtures share a pinned clock, so the list starts in id-DESC order.
    const before = [first.id, second.id].sort((left, right) => (left < right ? 1 : -1));
    expect(
      (await readJson<DataBody<ModelRoutePublic[]>>(await callList(adminHeaders()))).data.map(
        (route) => route.id,
      ),
    ).toEqual(before);

    // `second` is the older of the two in list order, so editing it must move it to the top.
    const edited = await callPatch(second.id, { maxAttempts: 5 }, adminHeaders());
    expect(edited.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(edited);
    expect(data.id).toBe(second.id);
    expect(data.createdAt).toBe(second.createdAt);
    expect(data.updatedAt).toBeGreaterThan(second.updatedAt);
    expect(
      (await readJson<DataBody<ModelRoutePublic[]>>(await callList(adminHeaders()))).data.map(
        (route) => route.id,
      ),
    ).toEqual([second.id, first.id]);
  });

  /**
   * A rejected edit must not quote the stored route back: the caller learns what was wrong
   * with *its* payload only, so a 400 cannot become a read of hidden fields.
   */
  it('quotes the submitted value, never the stored route, in a validation error', async () => {
    const provider = makeProvider('anthropic', 'no-echo-provider');
    const created = makeRoute(
      routeBody(provider, 'route-no-echo', {
        systemPrompt: 'stored prompt that must stay hidden',
        description: 'stored description that must stay hidden',
      }),
    );

    for (const body of [
      { targets: [] },
      { strategy: 'magic' },
      { maxAttempts: 9 },
      { displayName: 'x'.repeat(121) },
      { targets: [{ providerId: 'ghost', upstreamModelId: 'm' }] },
    ]) {
      const response = await callPatch(created.id, body, adminHeaders());
      expect(response.status, JSON.stringify(body)).toBe(400);
      const text = await response.text();
      expect(text, JSON.stringify(body)).not.toContain('stored prompt that must stay hidden');
      expect(text, JSON.stringify(body)).not.toContain('stored description that must stay hidden');
      expect(text, JSON.stringify(body)).not.toContain(created.id);
    }
    expect(getRoute(created.id)).toEqual(created);
  });
});

describe('model route API verification: preview projection contract', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * `selected` is the attempt order of the *usable* pool and `maxAttempts` is reported
   * beside it, so the console can render "will try N of M targets". Candidates enumerate
   * the whole pool: attempt order first, then everything that cannot serve.
   */
  it('reports every pool member once with attempt order kept ahead of the exclusions', async () => {
    const provider = makeProvider('anthropic', 'projection-provider');
    const created = makeRoute({
      publicModelId: 'route-projection',
      maxAttempts: 1,
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-one' },
        { providerId: provider.id, upstreamModelId: 'model-two' },
        { providerId: provider.id, upstreamModelId: 'model-three', enabled: false },
      ],
    });

    const preview = await readJson<DataBody<RoutePreviewPayload>>(
      await callPreview(created.id, adminHeaders()),
    );
    const payload = preview.data;
    expect(payload.maxAttempts).toBe(1);
    // The budget is a relay-side slice, not a filter on the dry run.
    expect(payload.selected.map((entry) => entry.upstreamModelId)).toEqual([
      'model-one',
      'model-two',
    ]);
    expect(payload.candidates.map((entry) => entry.upstreamModelId)).toEqual([
      'model-one',
      'model-two',
      'model-three',
    ]);
    expect(payload.candidates.map((entry) => entry.order)).toEqual([0, 1, null]);
    expect(payload.candidates.map((entry) => entry.eligible)).toEqual([true, true, false]);
    expect(at(payload.candidates, 2).reason).toBe('target_disabled');
    // Positions are the stored failover priority, independent of eligibility.
    expect(payload.candidates.map((entry) => entry.position)).toEqual([0, 1, 2]);
  });
});
