import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoutePreviewPayload } from '@/app/api/admin/model-routes/_shared';
import { closeDb, queryOne } from '@/lib/db';
import {
  getRoute,
  listRouteTargetStates,
  recordRouteFailure,
  selectRouteTargets,
} from '@/lib/model-routes';
import { updateProvider } from '@/lib/providers';
import type { ModelRoutePublic } from '@/lib/types';
import { adminHeaders, prepareTestEnv, readJson } from '../test-helpers';
import {
  at,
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
 * C-ADMIN-ROUTE-API dry run: `POST /api/admin/model-routes/[id]/preview`.
 *
 * The value of a preview is that it is **free**: it must show what the next request would
 * do while advancing no cursor, writing no failure counter and contacting no upstream.
 * Every one of those three non-effects is asserted here, against the real kernel state.
 */
describe('model route API: preview dry run', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeDb();
  });

  /** How many rotation-cursor rows exist for one route (a preview must create none). */
  function cursorRows(routeId: string): number {
    const row = queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM model_route_cursor WHERE route_id = ?',
      [routeId],
    );
    return Number(row?.total ?? 0);
  }

  async function readPreview(
    id: string,
    query = '',
    headers: Record<string, string> = adminHeaders(),
  ): Promise<RoutePreviewPayload> {
    const response = await callPreview(id, headers, query);
    expect(response.status).toBe(200);
    return (await readJson<DataBody<RoutePreviewPayload>>(response)).data;
  }

  it('answers the documented payload for the primary protocol', async () => {
    const provider = makeProvider('anthropic', 'preview-provider');
    const created = makeRoute(
      routeBody(provider, 'route-preview', { systemPrompt: 'Be terse.', maxAttempts: 3 }),
    );

    const preview = await readPreview(created.id);
    expect(preview.publicModelId).toBe('route-preview');
    expect(preview.displayName).toBe('route-preview');
    expect(preview.strategy).toBe('failover');
    expect(preview.maxAttempts).toBe(3);
    expect(preview.enabled).toBe(true);
    // No `?protocol=`: the pool of the first (primary) target is described.
    expect(preview.protocol).toBe('anthropic');
    expect(preview.effectiveSystemPrompt).toBe('Be terse.');
    expect(preview.selected).toHaveLength(1);
    expect(Object.keys(at(preview.selected, 0)).sort()).toEqual([
      'protocol',
      'providerName',
      'targetId',
      'upstreamModelId',
      'weight',
    ]);
    expect(preview.selected[0]).toMatchObject({
      targetId: at(created.targets, 0).id,
      providerName: provider.name,
      protocol: 'anthropic',
      upstreamModelId: 'claude-3-5-sonnet',
      weight: 1,
    });
    expect(preview.candidates).toHaveLength(1);
    expect(at(preview.candidates, 0)).toMatchObject({
      targetId: at(created.targets, 0).id,
      providerId: provider.id,
      eligible: true,
      reason: null,
      message: null,
      order: 0,
      coolingDown: false,
      consecutiveFailures: 0,
    });
  });

  it('lists the targets that cannot serve the endpoint, with a reason', async () => {
    const anthropic = makeProvider('anthropic', 'mixed-anthropic');
    const openai = makeProvider('openai', 'mixed-openai');
    const created = makeRoute({
      publicModelId: 'route-mixed',
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-3-5-sonnet' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o-mini' },
      ],
    });

    const anthropicPool = await readPreview(created.id);
    expect(anthropicPool.selected.map((entry) => entry.upstreamModelId)).toEqual([
      'claude-3-5-sonnet',
    ]);
    const blocked = anthropicPool.candidates.filter((entry) => !entry.eligible);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({
      upstreamModelId: 'gpt-4o-mini',
      protocol: 'openai',
      eligible: false,
      reason: 'protocol_mismatch',
      order: null,
    });
    // The message names both protocols, which is what the console shows an admin.
    expect(at(blocked, 0).message).toContain('openai');
    expect(at(blocked, 0).message).toContain('anthropic');

    // The other pool is the mirror image: no cross-protocol translation exists here.
    const openaiPool = await readPreview(created.id, '?protocol=openai');
    expect(openaiPool.protocol).toBe('openai');
    expect(openaiPool.selected.map((entry) => entry.upstreamModelId)).toEqual(['gpt-4o-mini']);
    const blockedForOpenai = openaiPool.candidates.filter((entry) => !entry.eligible);
    expect(blockedForOpenai[0]).toMatchObject({
      upstreamModelId: 'claude-3-5-sonnet',
      reason: 'protocol_mismatch',
    });
  });

  it('reports a switched-off target and a switched-off provider', async () => {
    const live = makeProvider('anthropic', 'state-live');
    const off = makeProvider('anthropic', 'state-off');
    const created = makeRoute({
      publicModelId: 'route-state',
      targets: [
        { providerId: off.id, upstreamModelId: 'model-off', enabled: false },
        { providerId: live.id, upstreamModelId: 'model-live' },
      ],
    });

    const preview = await readPreview(created.id);
    const disabledTarget = preview.candidates.find(
      (entry) => entry.upstreamModelId === 'model-off',
    );
    expect(disabledTarget).toMatchObject({ eligible: false, reason: 'target_disabled' });
    expect(preview.selected.map((entry) => entry.upstreamModelId)).toEqual(['model-live']);

    updateProvider(live.id, { enabled: false });
    const afterProviderOff = await readPreview(created.id);
    expect(afterProviderOff.selected).toEqual([]);
    const reasons = afterProviderOff.candidates.map((entry) => entry.reason);
    expect(reasons).toContain('provider_disabled');
    expect(reasons).toContain('target_disabled');
  });

  it('moves a cooling-down target to the tail but keeps it eligible', async () => {
    const provider = makeProvider('anthropic', 'cooldown-provider');
    const created = makeRoute({
      publicModelId: 'route-cooldown',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-primary' },
        { providerId: provider.id, upstreamModelId: 'model-standby' },
      ],
    });
    const primary = at(created.targets, 0);
    const standby = at(created.targets, 1);
    recordRouteFailure(created.id, primary.id);

    const preview = await readPreview(created.id);
    // Healthy first, cooling target last - and never removed from the pool.
    expect(preview.selected.map((entry) => entry.targetId)).toEqual([standby.id, primary.id]);
    expect(at(preview.candidates, 0)).toMatchObject({
      targetId: standby.id,
      eligible: true,
      coolingDown: false,
    });
    expect(at(preview.candidates, 1)).toMatchObject({
      targetId: primary.id,
      eligible: true,
      coolingDown: true,
      consecutiveFailures: 1,
    });
    expect(at(preview.candidates, 1).cooldownUntil).toBeGreaterThan(Date.now());
  });

  it('does not advance the round-robin cursor', async () => {
    const provider = makeProvider('anthropic', 'cursor-provider');
    const created = makeRoute({
      publicModelId: 'route-cursor',
      strategy: 'round-robin',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-a' },
        { providerId: provider.id, upstreamModelId: 'model-b' },
        { providerId: provider.id, upstreamModelId: 'model-c' },
      ],
    });

    const first = await readPreview(created.id);
    const second = await readPreview(created.id);
    expect(second.selected.map((entry) => entry.targetId)).toEqual(
      first.selected.map((entry) => entry.targetId),
    );
    // Nothing was persisted: no cursor row, no weight blob.
    expect(cursorRows(created.id)).toBe(0);

    // The preview promised exactly what the next real request gets, and that request is
    // what advances the cursor.
    const route = getRoute(created.id) as ModelRoutePublic;
    const next = selectRouteTargets(route, 'anthropic');
    expect(next.candidates.map((target) => target.id)).toEqual(
      first.selected.map((entry) => entry.targetId),
    );
    expect(cursorRows(created.id)).toBe(1);
  });

  it('does not consume a turn of a weighted pool either', async () => {
    const provider = makeProvider('anthropic', 'weighted-provider');
    const created = makeRoute({
      publicModelId: 'route-weighted',
      strategy: 'weighted',
      targets: [
        { providerId: provider.id, upstreamModelId: 'model-light', weight: 1 },
        { providerId: provider.id, upstreamModelId: 'model-heavy', weight: 3 },
      ],
    });

    const first = await readPreview(created.id);
    const second = await readPreview(created.id);
    expect(second.selected.map((entry) => entry.targetId)).toEqual(
      first.selected.map((entry) => entry.targetId),
    );
    expect(cursorRows(created.id)).toBe(0);

    const route = getRoute(created.id) as ModelRoutePublic;
    const next = selectRouteTargets(route, 'anthropic');
    expect(next.candidates.map((target) => target.id)).toEqual(
      first.selected.map((entry) => entry.targetId),
    );
  });

  it('writes no failure counter and no cooldown', async () => {
    const provider = makeProvider('anthropic', 'counter-provider');
    const created = makeRoute(routeBody(provider, 'route-counter'));
    const before = listRouteTargetStates(created.id);

    await readPreview(created.id);
    await readPreview(created.id);

    expect(listRouteTargetStates(created.id)).toEqual(before);
    expect(listRouteTargetStates(created.id)[0]).toMatchObject({
      consecutiveFailures: 0,
      cooldownUntil: null,
      coolingDown: false,
    });
  });

  it('never contacts an upstream', async () => {
    const provider = makeProvider('anthropic', 'no-fetch-provider');
    const created = makeRoute(routeBody(provider, 'route-no-fetch'));
    const fetchSpy = vi.fn(() => {
      throw new Error('a preview must never call an upstream');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const preview = await readPreview(created.id);
    expect(preview.selected).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('echoes the effective system prompt, null when the route has none', async () => {
    const provider = makeProvider('anthropic', 'prompt-provider');
    const withPrompt = makeRoute(
      routeBody(provider, 'route-prompt', { systemPrompt: 'Answer in English.' }),
    );
    expect((await readPreview(withPrompt.id)).effectiveSystemPrompt).toBe('Answer in English.');

    const withoutPrompt = makeRoute(routeBody(provider, 'route-no-prompt'));
    expect((await readPreview(withoutPrompt.id)).effectiveSystemPrompt).toBeNull();
  });

  it('previews a disabled route and an all-excluded pool without failing', async () => {
    const openai = makeProvider('openai', 'disabled-route-provider');
    const created = makeRoute({
      publicModelId: 'route-disabled',
      enabled: false,
      targets: [{ providerId: openai.id, upstreamModelId: 'gpt-4o-mini' }],
    });

    const preview = await readPreview(created.id, '?protocol=anthropic');
    expect(preview.enabled).toBe(false);
    expect(preview.selected).toEqual([]);
    expect(at(preview.candidates, 0)).toMatchObject({
      eligible: false,
      reason: 'protocol_mismatch',
    });
  });

  it('reflects a pool edit made through PATCH', async () => {
    const provider = makeProvider('anthropic', 'preview-sync-provider');
    const created = makeRoute(routeBody(provider, 'route-preview-sync'));
    const before = await readPreview(created.id);
    expect(before.selected.map((entry) => entry.upstreamModelId)).toEqual([
      'claude-3-5-sonnet',
    ]);

    const patched = await callPatch(
      created.id,
      { targets: [{ providerId: provider.id, upstreamModelId: 'model-new', weight: 5 }] },
      adminHeaders(),
    );
    expect(patched.status).toBe(200);

    const after = await readPreview(created.id);
    expect(after.selected.map((entry) => entry.upstreamModelId)).toEqual(['model-new']);
    expect(at(after.selected, 0).weight).toBe(5);
  });

  it('answers 404 for an unknown route and 400 for an unsupported protocol', async () => {
    const missing = await callPreview('no-such-route', adminHeaders());
    expect(missing.status).toBe(404);
    expect((await readJson<ErrorBody>(missing)).error.message).toBe('route not found');

    const provider = makeProvider('anthropic', 'bad-protocol-provider');
    const created = makeRoute(routeBody(provider, 'route-bad-protocol'));
    const bad = await callPreview(created.id, adminHeaders(), '?protocol=grpc');
    expect(bad.status).toBe(400);
    expect((await readJson<ErrorBody>(bad)).error.message).toMatch(/protocol must be/);
  });
});
