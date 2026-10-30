import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '@/lib/db';
import { getRoute } from '@/lib/model-routes';
import type { ModelRoutePublic } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import {
  callCreate,
  callDelete,
  callGet,
  callList,
  callPatch,
  callPreview,
  makeProvider,
  routeBody,
} from './route-api-fixtures';

/**
 * C-ADMIN-ROUTE-API guard matrix.
 *
 * Every method of the surface is exercised three times - as a guest, as a `member` and as
 * an `admin` - because C-GUARD is the only thing standing between a signed-in member and
 * the routing table. The 401/403 cases also assert the *absence* of route data: a guard
 * that answered before the handler ran must not be the only reason no field leaked.
 */
describe('model route API guards', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  interface GuardCase {
    name: string;
    run: (headers: Record<string, string>) => Promise<Response>;
    /** Status an admitted admin must get, so "the guard passed" is proven per method. */
    adminStatus: number;
  }

  function buildCases(route: ModelRoutePublic, providerId: string): GuardCase[] {
    return [
      {
        name: 'GET /api/admin/model-routes',
        run: (headers) => callList(headers),
        adminStatus: 200,
      },
      {
        name: 'POST /api/admin/model-routes',
        run: (headers) =>
          callCreate(
            { publicModelId: 'guard-created', targets: [{ providerId, upstreamModelId: 'm' }] },
            headers,
          ),
        adminStatus: 201,
      },
      {
        name: 'GET /api/admin/model-routes/[id]',
        run: (headers) => callGet(route.id, headers),
        adminStatus: 200,
      },
      {
        name: 'PATCH /api/admin/model-routes/[id]',
        run: (headers) => callPatch(route.id, { displayName: 'renamed' }, headers),
        adminStatus: 200,
      },
      {
        name: 'POST /api/admin/model-routes/[id]/preview',
        run: (headers) => callPreview(route.id, headers),
        adminStatus: 200,
      },
      {
        name: 'DELETE /api/admin/model-routes/[id]',
        run: (headers) => callDelete(route.id, headers),
        adminStatus: 204,
      },
    ];
  }

  /** A live route plus the provider its pool points at, for the identifier-based cases. */
  async function arrange(): Promise<{ route: ModelRoutePublic; providerId: string }> {
    const provider = makeProvider('anthropic', 'guard-provider');
    const created = await callCreate(routeBody(provider, 'route-alpha'), adminHeaders());
    // The fixture itself must work, otherwise a 401 below could be hiding a broken case.
    expect(created.status).toBe(201);
    const route = getRoute('route-alpha');
    expect(route).not.toBeNull();
    return { route: route as ModelRoutePublic, providerId: provider.id };
  }

  it('answers 401 with the C3 envelope for every endpoint when nobody is signed in', async () => {
    const { route, providerId } = await arrange();
    for (const testCase of buildCases(route, providerId)) {
      const response = await testCase.run({});
      expect(response.status, `guest ${testCase.name}`).toBe(401);
      expect(await readJson(response), `guest ${testCase.name}`).toEqual({
        error: { message: 'unauthorized' },
      });
    }
  });

  it('never leaks a route field in a guest answer', async () => {
    const { route, providerId } = await arrange();
    for (const testCase of buildCases(route, providerId)) {
      const text = await (await testCase.run({})).text();
      expect(text, testCase.name).not.toContain(route.publicModelId);
      expect(text, testCase.name).not.toContain(route.displayName);
      expect(text, testCase.name).not.toContain(route.id);
      expect(text, testCase.name).not.toContain('claude-3-5-sonnet');
    }
  });

  it('answers 403 for a member on every endpoint and leaves the table untouched', async () => {
    const { route, providerId } = await arrange();
    const headers = memberHeaders(createMemberUser('route-reader'));
    const before = getRoute(route.id);
    for (const testCase of buildCases(route, providerId)) {
      const response = await testCase.run(headers);
      expect(response.status, `member ${testCase.name}`).toBe(403);
      const body = await readJson(response);
      expect(body, `member ${testCase.name}`).toEqual({ error: { message: 'forbidden' } });
      expect(JSON.stringify(body), testCase.name).not.toContain(route.publicModelId);
      expect(JSON.stringify(body), testCase.name).not.toContain(route.id);
    }
    // The member's PATCH/DELETE were rejected before the handler, not somewhere inside it.
    expect(getRoute(route.id)).toEqual(before);
    expect(getRoute('guard-created')).toBeNull();
  });

  it('admits an admin to every method of the surface', async () => {
    const { route, providerId } = await arrange();
    const headers = adminHeaders();
    for (const testCase of buildCases(route, providerId)) {
      const response = await testCase.run(headers);
      expect(response.status, `admin ${testCase.name}`).toBe(testCase.adminStatus);
    }
    // DELETE ran last, so the route the member could not remove is gone.
    expect(getRoute(route.id)).toBeNull();
  });
});
