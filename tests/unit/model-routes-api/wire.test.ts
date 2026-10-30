import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RoutePreviewPayload } from '@/app/api/admin/model-routes/_shared';
import * as collectionRoute from '@/app/api/admin/model-routes/route';
import * as itemRoute from '@/app/api/admin/model-routes/[id]/route';
import * as previewRouteHandler from '@/app/api/admin/model-routes/[id]/preview/route';
import { closeDb, execute } from '@/lib/db';
import { findModelByModelId } from '@/lib/model-catalog';
import { getRoute } from '@/lib/model-routes';
import { createUser, updateUser } from '@/lib/users';
import type { ModelRoutePublic, RouteTargetPublic } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  bootstrapAdmin,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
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

const root = process.cwd();

/**
 * C-ADMIN-ROUTE-API wire surface, the parts the CRUD suite does not reach:
 *
 *  - the three handler modules really exist at the documented paths and export exactly
 *    the documented methods (an endpoint that is only documented is not an endpoint);
 *  - the guard is driven by the real session store, so "signed out" means an expired,
 *    revoked or tampered session and "no longer allowed" means a disabled administrator;
 *  - every answer - success, validation error, 404, 413, 204 - carries the C4 envelope
 *    and the shared `no-store` header;
 *  - the numeric and string bounds of the kernel are pinned from the HTTP side, so a
 *    regression in normalization shows up as a wrong status code rather than as a
 *    silently clamped field.
 */
describe('model route API wire: endpoint inventory', () => {
  const ROUTE_FILES = [
    'admin/model-routes/route.ts',
    'admin/model-routes/[id]/route.ts',
    'admin/model-routes/[id]/preview/route.ts',
  ];

  it('ships a handler module for every documented endpoint', () => {
    for (const relative of ROUTE_FILES) {
      const absolute = path.join(root, 'src/app/api', relative);
      expect(fs.existsSync(absolute), `${relative} is missing`).toBe(true);
    }
  });

  it('exports exactly the documented methods per endpoint', () => {
    // Next.js config exports (`runtime`, `dynamic`) share the module namespace with the
    // handlers; only the HTTP verbs are the endpoint surface.
    const verbsOf = (module: Record<string, unknown>): string[] =>
      Object.keys(module)
        .filter((key) => /^[A-Z]+$/.test(key))
        .sort();
    // The collection: list + create. An accidentally exported PATCH/DELETE here would
    // become a reachable endpoint that no contract describes.
    expect(verbsOf(collectionRoute)).toEqual(['GET', 'POST']);
    expect(verbsOf(itemRoute)).toEqual(['DELETE', 'GET', 'PATCH']);
    expect(verbsOf(previewRouteHandler)).toEqual(['POST']);
  });
});

describe('model route API wire: guard driven by the real session store', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  interface Lifecycle {
    name: string;
    headers: () => Record<string, string>;
    /** SQL applied after the session exists, to kill it the way production would. */
    kill: string;
  }

  const LIFECYCLES: Lifecycle[] = [
    {
      name: 'an expired session',
      // Built inside the test: `prepareTestEnv` replaces the database, so a session
      // created while this table literal is evaluated would already be gone.
      headers: () => sessionHeadersFor(bootstrapAdmin().id, 'expired-admin'),
      kill: 'UPDATE user_sessions SET expires_at = 1',
    },
    {
      name: 'a revoked session',
      headers: () => sessionHeadersFor(bootstrapAdmin().id, 'revoked-admin'),
      kill: 'UPDATE user_sessions SET revoked_at = 1',
    },
  ];

  it('answers 401 for an expired or revoked session on every endpoint', async () => {
    for (const lifecycle of LIFECYCLES) {
      // A fresh database per lifecycle: the kill statement is deliberately global.
      prepareTestEnv();
      const provider = makeProvider('anthropic', `lifecycle-${lifecycle.name.length}`);
      const created = makeRoute(routeBody(provider, 'route-lifecycle'));
      const headers = lifecycle.headers();
      execute(lifecycle.kill);

      const calls: Array<[string, Promise<Response>]> = [
        ['list', callList(headers)],
        ['create', callCreate(routeBody(provider, 'route-lifecycle-2'), headers)],
        ['get', callGet(created.id, headers)],
        ['patch', callPatch(created.id, { displayName: 'nope' }, headers)],
        ['preview', callPreview(created.id, headers)],
        ['delete', callDelete(created.id, headers)],
      ];
      for (const [label, pending] of calls) {
        const response = await pending;
        expect(response.status, `${lifecycle.name} ${label}`).toBe(401);
        const body = await readJson<ErrorBody>(response);
        expect(body, `${lifecycle.name} ${label}`).toEqual({
          error: { message: 'unauthorized' },
        });
      }
      // The refused writes changed nothing.
      expect(getRoute(created.id)?.displayName).toBe('route-lifecycle');
      expect(getRoute('route-lifecycle-2')).toBeNull();
    }
  });

  it('answers 401 for a tampered cookie and never echoes it back', async () => {
    const provider = makeProvider('anthropic', 'tampered-provider');
    const created = makeRoute(routeBody(provider, 'route-tampered'));
    const tampered = { cookie: 'aragon_session=0123456789abcdef.0123456789abcdef' };

    for (const [label, response] of [
      ['list', await callList(tampered)],
      ['get', await callGet(created.id, tampered)],
      ['preview', await callPreview(created.id, tampered)],
    ] as const) {
      expect(response.status, label).toBe(401);
      const text = await response.text();
      expect(text, label).not.toContain('0123456789abcdef');
      expect(text, label).not.toContain('route-tampered');
    }
  });

  it('refuses a disabled administrator with 401 and no route data', async () => {
    const owner = bootstrapAdmin();
    const second = createUser({
      username: 'second-admin',
      password: TEST_MEMBER_PASSWORD,
      role: 'admin',
    });
    const headers = sessionHeadersFor(second.id, 'disabled-admin');
    // A live session, but the account is switched off after it was created.
    updateUser(second.id, { status: 'disabled' }, Date.now(), { actorId: owner.id });

    const provider = makeProvider('anthropic', 'disabled-admin-provider');
    const created = makeRoute(routeBody(provider, 'route-disabled-admin'));

    for (const [label, response] of [
      ['list', await callList(headers)],
      ['create', await callCreate(routeBody(provider, 'route-disabled-admin-2'), headers)],
      ['get', await callGet(created.id, headers)],
      ['patch', await callPatch(created.id, { displayName: 'nope' }, headers)],
      ['preview', await callPreview(created.id, headers)],
      ['delete', await callDelete(created.id, headers)],
    ] as const) {
      expect(response.status, label).toBe(401);
      const text = await response.text();
      expect(text, label).not.toContain('route-disabled-admin');
      expect(text, label).not.toContain(created.id);
    }
    expect(getRoute(created.id)?.displayName).toBe('route-disabled-admin');
  });
});

describe('model route API wire: envelopes and headers', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    delete process.env.MAX_REQUEST_BODY_BYTES;
    closeDb();
  });

  function expectJsonNoStore(response: Response, label: string): void {
    expect(response.headers.get('content-type'), label).toContain('application/json');
    expect(response.headers.get('cache-control'), label).toBe('no-store');
  }

  it('keeps the C4 envelope and the no-store header on every success answer', async () => {
    const provider = makeProvider('anthropic', 'envelope-provider');
    const created = makeRoute(routeBody(provider, 'route-envelope'));
    const headers = adminHeaders();

    const list = await callList(headers);
    expectJsonNoStore(list, 'list');
    expect(Object.keys(await readJson(list))).toEqual(['data']);

    const get = await callGet(created.id, headers);
    expectJsonNoStore(get, 'get');
    expect(Object.keys(await readJson(get))).toEqual(['data']);

    const patch = await callPatch(created.id, { displayName: 'Envelope' }, headers);
    expectJsonNoStore(patch, 'patch');
    expect(Object.keys(await readJson(patch))).toEqual(['data']);

    const preview = await callPreview(created.id, headers);
    expectJsonNoStore(preview, 'preview');
    expect(Object.keys(await readJson(preview))).toEqual(['data']);

    const create = await callCreate(routeBody(provider, 'route-envelope-2'), headers);
    expect(create.status).toBe(201);
    expectJsonNoStore(create, 'create');
    expect(Object.keys(await readJson(create))).toEqual(['data']);

    const remove = await callDelete(created.id, headers);
    expect(remove.status).toBe(204);
    // 204 carries no entity: no body, no content-type, still uncacheable.
    expect(remove.headers.get('content-type')).toBeNull();
    expect(remove.headers.get('cache-control')).toBe('no-store');
    expect(await remove.text()).toBe('');
  });

  it('keeps the error envelope and the no-store header on every failure answer', async () => {
    const provider = makeProvider('anthropic', 'envelope-error-provider');
    const created = makeRoute(routeBody(provider, 'route-envelope-error'));
    const headers = adminHeaders();

    process.env.MAX_REQUEST_BODY_BYTES = '64';
    const failures: Array<[string, Response, number]> = [
      ['malformed json', await callCreate('not json at all', headers), 400],
      ['empty body', await callCreate(undefined, headers), 400],
      ['oversized body', await callCreate({ publicModelId: 'x'.repeat(200) }, headers), 413],
    ];
    // The budget is a property of the shared body reader, not of this route: restoring it
    // is what lets the remaining cases reach the domain validation at all.
    delete process.env.MAX_REQUEST_BODY_BYTES;
    failures.push(
      ['duplicate name', await callCreate(routeBody(provider, 'route-envelope-error'), headers), 400],
      ['unknown id', await callGet('missing-route', headers), 404],
      ['unknown id patch', await callPatch('missing-route', { displayName: 'x' }, headers), 404],
      ['unknown id preview', await callPreview('missing-route', headers), 404],
      ['bad protocol', await callPreview(created.id, headers, '?protocol=grpc'), 400],
    );

    for (const [label, response, status] of failures) {
      expect(response.status, label).toBe(status);
      expectJsonNoStore(response, label);
      const body = await readJson<ErrorBody>(response);
      expect(Object.keys(body), label).toEqual(['error']);
      expect(Object.keys(body.error), label).toEqual(['message']);
      expect(body.error.message.length, label).toBeGreaterThan(0);
    }
  });
});

describe('model route API wire: normalization bounds over HTTP', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('accepts the documented maxima and rejects one past them', async () => {
    const provider = makeProvider('anthropic', 'bounds-provider');
    const headers = adminHeaders();
    const target = { providerId: provider.id, upstreamModelId: 'claude-3-5-sonnet' };

    const longest = await callCreate(
      { publicModelId: 'm'.repeat(200), targets: [target] },
      headers,
    );
    expect(longest.status).toBe(201);
    expect((await readJson<DataBody<ModelRoutePublic>>(longest)).data.publicModelId).toHaveLength(
      200,
    );

    const tooLong = await callCreate({ publicModelId: 'm'.repeat(201), targets: [target] }, headers);
    expect(tooLong.status).toBe(400);
    expect((await readJson<ErrorBody>(tooLong)).error.message).toMatch(/at most 200 characters/);

    const lightest = await callCreate(
      {
        publicModelId: 'route-weight-floor',
        targets: [{ ...target, weight: 1 }],
        displayName: 'd'.repeat(120),
      },
      headers,
    );
    expect(lightest.status).toBe(201);
    const lightestBody = await readJson<DataBody<ModelRoutePublic>>(lightest);
    expect(at(lightestBody.data.targets, 0).weight).toBe(1);
    expect(lightestBody.data.displayName).toHaveLength(120);

    const heaviest = await callCreate(
      { publicModelId: 'route-weight-ceiling', targets: [{ ...target, weight: 100 }] },
      headers,
    );
    expect(heaviest.status).toBe(201);
    expect(at((await readJson<DataBody<ModelRoutePublic>>(heaviest)).data.targets, 0).weight).toBe(
      100,
    );

    for (const [label, weight, expectation] of [
      ['a fractional weight', 1.5, /weight must be an integer between 1 and 100/],
      ['a non numeric weight', 'heavy', /weight must be an integer between 1 and 100/],
    ] as const) {
      const rejected = await callCreate(
        { publicModelId: 'route-bad-weight', targets: [{ ...target, weight }] },
        headers,
      );
      expect(rejected.status, label).toBe(400);
      expect((await readJson<ErrorBody>(rejected)).error.message, label).toMatch(expectation);
    }
  });

  it('accepts every documented attempt budget and strategy', async () => {
    const provider = makeProvider('anthropic', 'attempt-provider');
    const headers = adminHeaders();
    const target = { providerId: provider.id, upstreamModelId: 'claude-3-5-sonnet' };

    for (const [maxAttempts, strategy] of [
      [1, 'failover'],
      [5, 'round-robin'],
      [2, 'weighted'],
    ] as const) {
      const created = await callCreate(
        { publicModelId: `route-${strategy}`, targets: [target], maxAttempts, strategy },
        headers,
      );
      expect(created.status, strategy).toBe(201);
      const body = await readJson<DataBody<ModelRoutePublic>>(created);
      expect(body.data.maxAttempts).toBe(maxAttempts);
      expect(body.data.strategy).toBe(strategy);
    }

    // The kernel's flag parser is shared with the provider form, so the console's
    // string form of a switch is accepted and stored as a boolean.
    const asString = await callCreate(
      {
        publicModelId: 'route-string-flag',
        targets: [{ ...target, enabled: 'false' }],
        enabled: 'false',
      },
      headers,
    );
    expect(asString.status).toBe(201);
    const flagBody = await readJson<DataBody<ModelRoutePublic>>(asString);
    expect(flagBody.data.enabled).toBe(false);
    expect(at(flagBody.data.targets, 0).enabled).toBe(false);
    // ... and a route created switched off is still gateable in the catalog.
    expect(findModelByModelId('route-string-flag')?.enabled).toBe(true);
  });

  it('accepts a pool exactly at the cap and fills displayName from publicModelId', async () => {
    const provider = makeProvider('anthropic', 'cap-provider');
    const headers = adminHeaders();
    const targets = Array.from({ length: 16 }, (_unused, index) => ({
      providerId: provider.id,
      upstreamModelId: `model-${index}`,
    }));

    const created = await callCreate(
      { publicModelId: 'route-cap', targets, displayName: '   ' },
      headers,
    );
    expect(created.status).toBe(201);
    const body = await readJson<DataBody<ModelRoutePublic>>(created);
    expect(body.data.targets.map((target: RouteTargetPublic) => target.position)).toEqual(
      Array.from({ length: 16 }, (_unused, index) => index),
    );
    // A blank label is not an error: it means "use the model name".
    expect(body.data.displayName).toBe('route-cap');
  });

  it('selects the pool of the requested protocol and rejects an unknown one', async () => {
    const anthropic = makeProvider('anthropic', 'wire-pool-anthropic');
    const openai = makeProvider('openai', 'wire-pool-openai');
    const created = makeRoute({
      publicModelId: 'route-wire-pool',
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-3-5-sonnet' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o-mini' },
      ],
    });
    const preview = async (query: string): Promise<DataBody<RoutePreviewPayload>> =>
      readJson<DataBody<RoutePreviewPayload>>(await callPreview(created.id, adminHeaders(), query));

    // No query and a blank query both describe the primary (first) target's pool.
    for (const query of ['', '?protocol=', '?protocol=%20%20']) {
      const body = await preview(query);
      expect(body.data.protocol, query).toBe('anthropic');
      expect(body.data.selected.map((entry) => entry.upstreamModelId), query).toEqual([
        'claude-3-5-sonnet',
      ]);
    }

    expect((await preview('?protocol=openai')).data.selected.map((entry) => entry.protocol)).toEqual(
      ['openai'],
    );

    // Protocol names are matched exactly: a stray capital is a 400, never a silent
    // default that would make the console describe a different pool than the gateway uses.
    for (const query of ['?protocol=Anthropic', '?protocol=OPENAI', '?protocol=both']) {
      const response = await callPreview(created.id, adminHeaders(), query);
      expect(response.status, query).toBe(400);
      expect((await readJson<ErrorBody>(response)).error.message, query).toMatch(
        /protocol must be/,
      );
    }
  });
});

