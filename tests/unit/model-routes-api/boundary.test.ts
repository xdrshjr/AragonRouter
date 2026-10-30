import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as modelsRoute from '@/app/api/v1/models/route';
import type { RoutePreviewPayload } from '@/app/api/admin/model-routes/_shared';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { closeDb, queryOne } from '@/lib/db';
import { findModelByModelId, setTierGrant } from '@/lib/model-catalog';
import {
  findRouteByPublicModelId,
  getRoute,
  listEnabledRoutes,
  listRouteTargetStates,
  recordRouteFailure,
  selectRouteTargets,
} from '@/lib/model-routes';
import { deleteProvider } from '@/lib/providers';
import { createUser } from '@/lib/users';
import type { ModelRoutePublic } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  jsonRequest,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import {
  BASE,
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

interface ClientModelEntry {
  id: string;
  object: string;
  owned_by: string;
  provider: string;
  display_name?: string;
}

/**
 * C-ADMIN-ROUTE-API across module boundaries.
 *
 * The route admin API is not an island: what it writes is read by the relay
 * (`findRouteByPublicModelId` / `listEnabledRoutes`), by the tier matrix
 * (`models` catalog row) and by the client model listing (`GET /api/v1/models`),
 * while what it renders comes from the routing kernel's health and cooldown state.
 *
 * Every case here therefore drives the **real** admin handlers and then asserts the
 * effect through the module that actually consumes it, because a change that keeps
 * `GET /api/admin/model-routes` green but breaks the client listing or the relay
 * lookup is exactly the failure a per-module suite cannot see.
 */
describe('model route API boundary: the client model listing', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    closeDb();
  });

  /** One system level credential plus the client headers that carry it. */
  function systemKey(id: string): Record<string, string> {
    return { 'x-api-key': createApiKey(`key-${id}`, id).key };
  }

  async function clientModels(headers: Record<string, string>): Promise<ClientModelEntry[]> {
    const response = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, { method: 'GET', headers }),
    );
    expect(response.status).toBe(200);
    const body = await readJson<{ object: string; data: ClientModelEntry[] }>(response);
    expect(body.object).toBe('list');
    return body.data;
  }

  /**
   * A route exists in local configuration, so clients must see it even when no upstream
   * answers. Without this hand-off "对外暴露为一种模型名" would be unreachable: a client
   * cannot call a model name the listing never advertises.
   */
  it('advertises a created route to clients and withdraws it on delete', async () => {
    // No upstream in this test: the listing may only rely on local configuration.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('a client model listing must survive an unreachable upstream');
      }),
    );
    const headers = systemKey('key-route-wire');
    const provider = makeProvider('anthropic', 'wire-provider');
    expect(await clientModels(headers)).toEqual([]);

    const created = await callCreate(
      routeBody(provider, 'route-wire', { displayName: 'Wire Route' }),
      adminHeaders(),
    );
    expect(created.status).toBe(201);
    const routeId = (await readJson<DataBody<ModelRoutePublic>>(created)).data.id;

    const listed = await clientModels(headers);
    expect(listed).toEqual([
      {
        id: 'route-wire',
        object: 'model',
        owned_by: 'aragon',
        provider: 'route',
        display_name: 'Wire Route',
      },
    ]);

    // The console renames the route; the client-facing label follows the same edit.
    const renamed = await callPatch(
      routeId,
      { displayName: 'Renamed Wire Route' },
      adminHeaders(),
    );
    expect(renamed.status).toBe(200);
    expect((await clientModels(headers)).map((entry) => entry.display_name)).toEqual([
      'Renamed Wire Route',
    ]);

    // Deleting the route takes the model name away from clients, and the catalog row
    // survives in the disabled state so the tier grants are still there.
    expect((await callDelete(routeId, adminHeaders())).status).toBe(204);
    expect(await clientModels(headers)).toEqual([]);
    expect(findModelByModelId('route-wire')?.enabled).toBe(false);
    expect(findModelByModelId('route-wire')?.provider).toBe('route');
  });

  /**
   * The whole point of the catalog upsert (C-ROUTE-CORE rule 3): a route name is gated by
   * `model_tier_grants` exactly like an upstream model, with no second rule invented by
   * this surface.
   */
  it('gates a route by the tier matrix the catalog row it wrote owns', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))));
    const provider = makeProvider('anthropic', 'wire-tier-provider');
    expect((await callCreate(routeBody(provider, 'route-tier-wire'), adminHeaders())).status).toBe(
      201,
    );

    const member = createUser({
      username: 'route-tier-member',
      password: TEST_MEMBER_PASSWORD,
      role: 'member',
      tier: 'basic',
    });
    const memberHeaders = {
      'x-api-key': createApiKeyForActor(
        'basic-key',
        { userId: member.id, role: 'member' },
        'key-route-tier-basic',
      ).key,
    };
    const adminKeyHeaders = systemKey('key-route-tier-system');

    // Default-open: a freshly created route is visible to the restricted key.
    expect((await clientModels(memberHeaders)).map((entry) => entry.id)).toEqual([
      'route-tier-wire',
    ]);

    // Closing the basic grant removes it for that tier only.
    setTierGrant('route-tier-wire', 'basic', false);
    expect(await clientModels(memberHeaders)).toEqual([]);
    expect((await clientModels(adminKeyHeaders)).map((entry) => entry.id)).toEqual([
      'route-tier-wire',
    ]);

    // Re-opening the grant is a catalog action, not a route edit: the route is unchanged.
    setTierGrant('route-tier-wire', 'basic', true);
    expect((await clientModels(memberHeaders)).map((entry) => entry.id)).toEqual([
      'route-tier-wire',
    ]);
  });
});

describe('model route API boundary: the relay lookup', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /**
   * The object `POST /api/admin/model-routes` returns must be consumable by the routing
   * kernel verbatim: the relay resolves the name, and the pool order the admin saved is
   * the order the kernel would attempt.
   */
  it('hands the saved route to the relay lookup and hides it when switched off', async () => {
    const alpha = makeProvider('anthropic', 'relay-alpha');
    const beta = makeProvider('anthropic', 'relay-beta');
    const created = makeRoute({
      publicModelId: 'route-relay',
      targets: [
        { providerId: alpha.id, upstreamModelId: 'model-primary' },
        { providerId: beta.id, upstreamModelId: 'model-standby' },
      ],
    });

    const resolved = findRouteByPublicModelId('route-relay');
    expect(resolved?.id).toBe(created.id);
    const selection = selectRouteTargets(resolved as ModelRoutePublic, 'anthropic');
    expect(selection.candidates.map((target) => target.upstreamModelId)).toEqual([
      'model-primary',
      'model-standby',
    ]);

    // Switching the route off is the admin's "stop serving this name" switch: the relay
    // stops resolving it while the admin list keeps showing it for editing.
    const off = await callPatch(created.id, { enabled: false }, adminHeaders());
    expect(off.status).toBe(200);
    expect(findRouteByPublicModelId('route-relay')).toBeNull();
    expect(listEnabledRoutes().some((route) => route.id === created.id)).toBe(false);
    const adminList = await readJson<DataBody<ModelRoutePublic[]>>(await callList(adminHeaders()));
    expect(adminList.data.map((route) => route.id)).toContain(created.id);
    // ... and the object the admin surface returns is still complete while it is off.
    expect(at(adminList.data, 0).enabled).toBe(false);

    const on = await callPatch(created.id, { enabled: true }, adminHeaders());
    expect(on.status).toBe(200);
    expect(findRouteByPublicModelId('route-relay')?.id).toBe(created.id);
  });

  /**
   * The admin surface addresses a route by row id or by `publicModelId`; the kernel
   * resolves both, so PATCH and preview must accept a deep link written by hand.
   */
  it('addresses PATCH and preview by publicModelId as well as by row id', async () => {
    const provider = makeProvider('anthropic', 'deep-link-provider');
    const created = makeRoute(routeBody(provider, 'route-deep-link'));

    const patched = await callPatch(created.publicModelId, { systemPrompt: 'Be exact.' }, adminHeaders());
    expect(patched.status).toBe(200);
    expect((await readJson<DataBody<ModelRoutePublic>>(patched)).data.systemPrompt).toBe('Be exact.');

    const preview = await callPreview(created.publicModelId, adminHeaders());
    expect(preview.status).toBe(200);
    const body = await readJson<DataBody<RoutePreviewPayload>>(preview);
    expect(body.data.publicModelId).toBe('route-deep-link');
    expect(body.data.effectiveSystemPrompt).toBe('Be exact.');
    // The route answered under both spellings, so nothing was duplicated or lost.
    expect(getRoute(created.id)?.systemPrompt).toBe('Be exact.');
  });
});

describe('model route API boundary: target health and pool edits', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  function stateRows(routeId: string): number {
    const row = queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM model_route_state WHERE route_id = ?',
      [routeId],
    );
    return Number(row?.total ?? 0);
  }

  /**
   * "targets 全量替换" must be a *pool* replacement, not a state reset: a target the
   * admin keeps (same provider + upstream model) keeps the failure count that drives its
   * cooldown, which is the whole reason the kernel matches on that pair.
   */
  it('keeps the health of a target that survives a pool replacement', async () => {
    const provider = makeProvider('anthropic', 'state-keep-provider');
    const created = makeRoute({
      publicModelId: 'route-state-keep',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-a' },
        { providerId: provider.id, upstreamModelId: 'model-b' },
      ],
    });
    const primary = at(created.targets, 0);
    const standby = at(created.targets, 1);
    recordRouteFailure(created.id, primary.id);
    recordRouteFailure(created.id, standby.id);
    const cooldownBefore = listRouteTargetStates(created.id).find(
      (state) => state.targetId === primary.id,
    )?.cooldownUntil;
    expect(cooldownBefore).toBeGreaterThan(Date.now());

    // Keep the failing target (with a new weight), drop the standby one.
    const patched = await callPatch(
      created.id,
      { targets: [{ providerId: provider.id, upstreamModelId: 'model-a', weight: 4 }] },
      adminHeaders(),
    );
    expect(patched.status).toBe(200);
    const { data } = await readJson<DataBody<ModelRoutePublic>>(patched);
    expect(data.targets.map((target) => target.id)).toEqual([primary.id]);
    expect(at(data.targets, 0).weight).toBe(4);

    const kept = listRouteTargetStates(created.id).find((state) => state.targetId === primary.id);
    expect(kept).toMatchObject({ consecutiveFailures: 1, cooldownUntil: cooldownBefore });
    // The dropped target really is gone, health row included - no orphan state.
    expect(listRouteTargetStates(created.id)).toHaveLength(1);
    expect(stateRows(created.id)).toBe(1);

    // And the console sees the same picture the kernel holds.
    const preview = await readJson<DataBody<RoutePreviewPayload>>(
      await callPreview(created.id, adminHeaders()),
    );
    expect(preview.data.selected.map((entry) => entry.targetId)).toEqual([primary.id]);
    expect(at(preview.data.candidates, 0)).toMatchObject({
      targetId: primary.id,
      eligible: true,
      coolingDown: true,
      consecutiveFailures: 1,
      cooldownUntil: cooldownBefore,
    });
  });

  /**
   * Deleting a route must not leave rotation or health rows behind: a later route that
   * reuses the `publicModelId` has a new row id, so stale rows would be invisible garbage
   * that still holds a cooldown for a target nobody owns.
   */
  it('clears the pool, the health rows and the rotation cursor on delete', async () => {
    const provider = makeProvider('anthropic', 'delete-cascade-provider');
    const created = makeRoute({
      publicModelId: 'route-delete-cascade',
      strategy: 'round-robin',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-a' },
        { providerId: provider.id, upstreamModelId: 'model-b' },
      ],
    });
    const route = getRoute(created.id) as ModelRoutePublic;
    // A real selection advances the cursor; a real failure writes a health row.
    selectRouteTargets(route, 'anthropic');
    recordRouteFailure(created.id, at(created.targets, 0).id);
    expect(stateRows(created.id)).toBe(1);
    const cursorBefore = queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM model_route_cursor WHERE route_id = ?',
      [created.id],
    );
    expect(Number(cursorBefore?.total ?? 0)).toBe(1);

    expect((await callDelete(created.id, adminHeaders())).status).toBe(204);

    for (const table of ['model_route_state', 'model_route_cursor', 'model_route_targets']) {
      const row = queryOne<{ total: number }>(
        `SELECT COUNT(*) AS total FROM ${table} WHERE route_id = ?`,
        [created.id],
      );
      expect(Number(row?.total ?? 0), `${table} rows left behind`).toBe(0);
    }
    expect(getRoute(created.id)).toBeNull();
  });

  /**
   * A provider can be deleted while routes point at it. The admin surface must keep
   * answering (an empty pool is a state to repair, not a 500) and must still refuse to
   * save a pool member that no longer exists.
   */
  it('survives the deletion of a provider its pool pointed at', async () => {
    const orphan = makeProvider('anthropic', 'orphan-provider');
    const replacement = makeProvider('anthropic', 'replacement-provider');
    const created = makeRoute(routeBody(orphan, 'route-orphan'));
    expect(deleteProvider(orphan.id)).toBe(true);

    const read = await callGet(created.id, adminHeaders());
    expect(read.status).toBe(200);
    const stored = (await readJson<DataBody<ModelRoutePublic>>(read)).data;
    // Either the target is gone (FK cascade) or it is reported as provider_missing; both
    // are honest, neither may be a server error or a silently broken pool.
    if (stored.targets.length > 0) {
      const preview = await readJson<DataBody<RoutePreviewPayload>>(
        await callPreview(created.id, adminHeaders()),
      );
      expect(preview.data.selected).toEqual([]);
      expect(at(preview.data.candidates, 0)).toMatchObject({
        eligible: false,
        reason: 'provider_missing',
      });
    } else {
      const preview = await callPreview(created.id, adminHeaders());
      expect(preview.status).toBe(200);
      const body = await readJson<DataBody<RoutePreviewPayload>>(preview);
      expect(body.data.selected).toEqual([]);
      expect(body.data.candidates).toEqual([]);
    }

    // Saving the dead provider back is rejected with the readable C4 envelope ...
    const rejected = await callPatch(
      created.id,
      { targets: [{ providerId: orphan.id, upstreamModelId: 'model-a' }] },
      adminHeaders(),
    );
    expect(rejected.status).toBe(400);
    expect((await readJson<ErrorBody>(rejected)).error.message).toMatch(/unknown provider/);

    // ... and the pool can be repaired through the same endpoint.
    const repaired = await callPatch(
      created.id,
      { targets: [{ providerId: replacement.id, upstreamModelId: 'model-a' }] },
      adminHeaders(),
    );
    expect(repaired.status).toBe(200);
    expect(
      (await readJson<DataBody<ModelRoutePublic>>(repaired)).data.targets.map(
        (target) => target.providerName,
      ),
    ).toEqual([replacement.name]);
  });

  /**
   * A preview is a read: it must not add a `request_logs` row, which is the audit trail
   * of traffic that actually happened.
   */
  it('writes no request log row for a preview', async () => {
    const provider = makeProvider('anthropic', 'preview-log-provider');
    const created = makeRoute(routeBody(provider, 'route-preview-log'));
    const countLogs = (): number => {
      const row = queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM request_logs');
      return Number(row?.total ?? 0);
    };
    const before = countLogs();

    expect((await callPreview(created.id, adminHeaders())).status).toBe(200);
    expect((await callPreview(created.id, adminHeaders(), '?protocol=openai')).status).toBe(200);

    expect(countLogs()).toBe(before);
  });
});
