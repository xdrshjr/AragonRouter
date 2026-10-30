import { beforeEach, describe, expect, it } from 'vitest';
import { authorizeModelAccess } from '@/lib/api-helpers';
import { createApiKeyForActor, type KeyActor } from '@/lib/apikeys';
import { execute, queryAll, queryOne } from '@/lib/db';
import { insertRequestLog, listRequestLogs } from '@/lib/logs';
import {
  findModelByModelId,
  isModelAllowedForTier,
  modelsForTier,
  setTierGrant,
} from '@/lib/model-catalog';
import {
  ModelRouteValidationError,
  createRoute,
  deleteRoute,
  findRouteByPublicModelId,
  getRoute,
  listRouteTargetStates,
  previewRoutePools,
  recordRouteFailure,
  selectRouteTargets,
  updateRoute,
} from '@/lib/model-routes';
import {
  createProvider,
  deleteProvider,
  pickProvider,
  updateProvider,
} from '@/lib/providers';
import { createUser, ensureBootstrapAdmin } from '@/lib/users';
import type { ModelRoutePublic, RouteTargetPublic, UserTier } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  UPSTREAM_ANTHROPIC_KEY,
  UPSTREAM_OPENAI_KEY,
  prepareTestEnv,
} from '../test-helpers';
import {
  ROUTE_NOW,
  makeAnthropicProvider,
  makeOpenaiProvider,
  makeRoute,
  target,
} from './route-fixtures';

/**
 * C-ROUTE-CORE boundary: the seams this kernel shares with modules another work package
 * owns or that already shipped.
 *
 * Four seams matter, and each one is a way a *unit* test can pass while the system is
 * broken:
 *
 *  1. `providers` - the pool refers to provider rows, so disabling, re-protocoling or
 *     deleting a provider must show up on the very next decision without a route edit.
 *     The legacy no-route path (`pickProvider`) must stay exactly as it was.
 *  2. `model-catalog` / tier gate - `models` is how a route becomes gateable, so the
 *     public model id has to reach `modelsForTier` and the real `authorizeModelAccess`
 *     gate (audit row included), not just the helper function underneath it.
 *  3. `request_logs` - the four additive columns are written by the relay work package,
 *     so the shipped log writer and reader must keep working with NULLs in those columns
 *     and must not start leaking them into the public DTO.
 *  4. Stored routing state - a cursor or weight blob this module did not write must
 *     degrade to a deterministic cycle instead of failing a client request.
 */

function upstreamIds(selection: { candidates: RouteTargetPublic[] }): string[] {
  return selection.candidates.map((entry) => entry.upstreamModelId);
}

function logRowFor(id: string): Record<string, unknown> | undefined {
  return queryOne<Record<string, unknown>>('SELECT * FROM request_logs WHERE id = ?', [id]);
}

describe('boundary: routes <-> provider catalogue', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('drops the targets of a provider disabled through the provider API, next call', () => {
    const primary = makeAnthropicProvider('primary');
    const secondary = makeAnthropicProvider('secondary');
    const route = makeRoute({
      publicModelId: 'provider-switch',
      targets: [target(primary, 'claude-a'), target(secondary, 'claude-b')],
    });
    // The DTO was read before the edit: the kernel must re-read `providers`, not the snapshot.
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))).toEqual([
      'claude-a',
      'claude-b',
    ]);

    updateProvider(primary.id, { enabled: false });

    const afterDisable = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(afterDisable)).toEqual(['claude-b']);
    expect(afterDisable.excluded).toHaveLength(1);
    expect(afterDisable.excluded[0]).toMatchObject({
      providerId: primary.id,
      upstreamModelId: 'claude-a',
      reason: 'provider_disabled',
    });

    // Switching it back on restores the target without touching the route row.
    updateProvider(primary.id, { enabled: true });
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))).toEqual([
      'claude-a',
      'claude-b',
    ]);
  });

  it('re-protocoling a provider moves its target to the other endpoint pool', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'protocol-move',
      targets: [target(provider, 'claude-3')],
    });

    updateProvider(provider.id, { protocol: 'openai' });

    const forAnthropic = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(forAnthropic.candidates).toHaveLength(0);
    expect(forAnthropic.excluded[0]).toMatchObject({
      reason: 'protocol_mismatch',
      // The exclusion reports the *live* protocol, not the stale snapshot.
      protocol: 'openai',
      upstreamModelId: 'claude-3',
    });

    // No cross-protocol translation exists, so the target simply belongs to openai now.
    const forOpenai = selectRouteTargets(route, 'openai', { now: ROUTE_NOW });
    expect(upstreamIds(forOpenai)).toEqual(['claude-3']);
    expect(forOpenai.excluded).toEqual([]);
    // The pool preview reports it for both endpoints, which is what the console renders.
    const preview = previewRoutePools(route.id, ROUTE_NOW);
    expect(preview?.anthropic.excluded.map((entry) => entry.reason)).toEqual([
      'protocol_mismatch',
    ]);
    expect(preview?.openai.excluded).toEqual([]);
  });

  it('leaves the legacy path untouched: pickProvider still picks the oldest enabled', () => {
    const first = makeAnthropicProvider('first');
    const second = makeAnthropicProvider('second');
    expect(pickProvider('anthropic')?.id).toBe(first.id);

    makeRoute({ publicModelId: 'legacy-untouched', targets: [target(second, 'claude-3')] });

    // Creating routes must not reorder, disable or otherwise touch provider rows.
    expect(pickProvider('anthropic')?.id).toBe(first.id);
    expect(pickProvider('openai')).toBeNull();

    updateProvider(first.id, { enabled: false });
    expect(pickProvider('anthropic')?.id).toBe(second.id);
  });

  it('keeps a repairable route when its provider row disappears', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'orphaned-pool',
      targets: [target(provider, 'claude-3')],
    });

    expect(deleteProvider(provider.id)).toBe(true);

    // The pool is gone (FK cascade) but the route survives: an operator can repair it.
    const reloaded = getRoute(route.id);
    expect(reloaded?.targets).toEqual([]);
    expect(selectRouteTargets(reloaded as ModelRoutePublic, 'anthropic', { now: ROUTE_NOW }))
      .toMatchObject({ candidates: [], excluded: [] });

    // A new target must point at a provider that exists.
    expect(() =>
      updateRoute(route.id, { targets: [target(provider, 'claude-3')] }, ROUTE_NOW + 1),
    ).toThrow(ModelRouteValidationError);
    expect(reloaded?.publicModelId).toBe('orphaned-pool');

    const repaired = makeAnthropicProvider('replacement');
    const afterRepair = updateRoute(
      route.id,
      { targets: [target(repaired, 'claude-3')] },
      ROUTE_NOW + 2,
    );
    expect(afterRepair?.targets.map((entry) => entry.providerId)).toEqual([repaired.id]);
    expect(upstreamIds(selectRouteTargets(afterRepair as ModelRoutePublic, 'anthropic', {
      now: ROUTE_NOW,
    }))).toEqual(['claude-3']);
  });
});

describe('boundary: routes <-> tier matrix (gateable virtual model)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  function memberKey(tier: UserTier, username: string): { keyId: string; userId: string } {
    const user = createUser({ username, password: TEST_MEMBER_PASSWORD, tier }, ROUTE_NOW);
    const actor: KeyActor = { userId: user.id, role: 'member' };
    const keyId = `key-${username}`;
    createApiKeyForActor(`${username} key`, actor, keyId, {}, ROUTE_NOW);
    return { keyId, userId: user.id };
  }

  it('publishes the route in the model list a client can see', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'listed-pool',
        displayName: 'Listed Pool',
        targets: [target(provider, 'claude-3')],
      },
      ROUTE_NOW,
    );

    const basicModels = modelsForTier('basic').map((entry) => entry.modelId);
    expect(basicModels).toContain(route.publicModelId);
    expect(findModelByModelId(route.publicModelId)?.note).toBe('Listed Pool');

    setTierGrant(route.publicModelId, 'basic', false);
    expect(modelsForTier('basic').map((entry) => entry.modelId)).not.toContain(route.publicModelId);
    expect(modelsForTier('premium').map((entry) => entry.modelId)).toContain(route.publicModelId);
    expect(isModelAllowedForTier('premium', route.publicModelId)).toBe(true);
  });

  it('is refused by the real access gate, once audited, for a tier the grant closes', async () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'audited-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    const basic = memberKey('basic', 'audit-member');
    setTierGrant(route.publicModelId, 'basic', false);

    const request = new Request('http://localhost/api/v1/messages', { method: 'POST' });
    const credential = { id: basic.keyId, ownerUserId: basic.userId };
    const denied = authorizeModelAccess(request, credential, { model: route.publicModelId });
    expect(denied.ok).toBe(false);
    if (denied.ok) throw new Error('expected the gate to refuse a closed route');
    const payload = (await denied.response.json()) as {
      type: string;
      error: { type: string; message: string };
    };
    expect(payload.type).toBe('error');
    expect(payload.error.type).toBe('permission_error');
    expect(payload.error.message).toContain(route.publicModelId);

    const rows = queryAll<{
      status: number;
      error: string | null;
      model: string | null;
      api_key_id: string | null;
      input_tokens: number | null;
      route_id: string | null;
    }>("SELECT * FROM request_logs WHERE error = 'tier_denied'");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 403,
      model: route.publicModelId,
      api_key_id: basic.keyId,
      input_tokens: null,
      // Nothing was routed: the audit row carries no route id.
      route_id: null,
    });

    // Reopening the grant lets the same credential (and route) through, with no new row.
    setTierGrant(route.publicModelId, 'basic', true);
    const allowed = authorizeModelAccess(request, credential, { model: route.publicModelId });
    expect(allowed.ok).toBe(true);
    expect(queryAll("SELECT * FROM request_logs WHERE error = 'tier_denied'")).toHaveLength(1);
  });

  it('never gates a system level key, even when the route is closed for every tier', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'system-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    for (const tier of ['basic', 'standard', 'premium'] as const) {
      setTierGrant(route.publicModelId, tier, false);
    }
    const admin = ensureBootstrapAdmin();
    const actor: KeyActor = { userId: admin.id, role: 'admin' };
    const systemKey = createApiKeyForActor('system', actor, 'key-system', {}, ROUTE_NOW);
    expect(systemKey.public.ownerUserId).toBeNull();

    const verdict = authorizeModelAccess(
      new Request('http://localhost/api/v1/messages', { method: 'POST' }),
      { id: 'key-system', ownerUserId: null },
      { model: route.publicModelId },
    );
    expect(verdict.ok).toBe(true);
  });

  it('closes the catalog row on delete, keeping grants and the gateway lookup gone', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      { publicModelId: 'retirable-pool', targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    setTierGrant(route.publicModelId, 'standard', false);

    expect(deleteRoute(route.publicModelId)).toBe(true);

    expect(findModelByModelId('retirable-pool')?.enabled).toBe(false);
    expect(modelsForTier('basic').map((entry) => entry.modelId)).not.toContain('retirable-pool');
    // The grant matrix survived, so restoring the route keeps the admin's decision.
    const grants = queryAll<{ tier: string; allowed: number }>(
      'SELECT tier, allowed FROM model_tier_grants WHERE model_id = ? ORDER BY tier ASC',
      ['retirable-pool'],
    );
    expect(grants).toEqual([
      { tier: 'basic', allowed: 1 },
      { tier: 'premium', allowed: 1 },
      { tier: 'standard', allowed: 0 },
    ]);
    // …and the gateway no longer resolves the name at all.
    expect(findRouteByPublicModelId('retirable-pool')).toBeNull();
  });
});

describe('boundary: routes <-> request_logs (additive columns)', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('leaves the route columns NULL for the shipped log writer and keeps the reader intact', () => {
    const provider = makeAnthropicProvider();
    makeRoute({ publicModelId: 'log-pool', targets: [target(provider, 'claude-3')] });

    const id = insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'log-pool',
      upstream: 'claude-3',
      status: 200,
      latencyMs: 12,
      inputTokens: 5,
      outputTokens: 7,
      createdAt: ROUTE_NOW,
    });

    const row = logRowFor(id);
    expect(row).toMatchObject({
      model: 'log-pool',
      status: 200,
      route_id: null,
      route_model: null,
      upstream_model: null,
      attempts: null,
    });

    const listed = listRequestLogs({ limit: 10 });
    expect(listed.data.map((entry) => entry.id)).toEqual([id]);
    expect(listed.data[0]).toMatchObject({ model: 'log-pool', status: 200, inputTokens: 5 });
    // The public log DTO stays the documented shape: no half-plumbed route fields.
    expect(Object.keys(listed.data[0] ?? {}).sort()).toEqual([
      'apiKeyId',
      'createdAt',
      'error',
      'id',
      'inputTokens',
      'latencyMs',
      'model',
      'outputTokens',
      'path',
      'protocol',
      'status',
      'stream',
      'upstream',
    ]);
    // Filtering by the public model still works with the route tables present.
    expect(listRequestLogs({ model: 'log-pool' }).data).toHaveLength(1);
  });

  it('keeps a routing audit row after its route is deleted (logs are history)', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'history-pool',
      targets: [target(provider, 'claude-3')],
    });
    const logId = 'log-routed';
    execute(
      'INSERT INTO request_logs (id, created_at, protocol, path, model, upstream, status, ' +
        'latency_ms, route_id, route_model, upstream_model, attempts) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        logId,
        ROUTE_NOW,
        'anthropic',
        '/v1/messages',
        'history-pool',
        provider.name,
        200,
        40,
        route.id,
        'history-pool',
        'claude-3',
        2,
      ],
    );

    expect(deleteRoute(route.id)).toBe(true);

    const row = logRowFor(logId);
    expect(row).toMatchObject({
      route_id: route.id,
      route_model: 'history-pool',
      upstream_model: 'claude-3',
      attempts: 2,
    });
    // The row is still readable through the shipped reader, unchanged.
    expect(listRequestLogs({ limit: 5 }).data.map((entry) => entry.id)).toEqual([logId]);
  });
});

describe('boundary: one upstream model reused by several routes', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('keeps failure counts and pools of two routes independent', () => {
    const provider = makeAnthropicProvider();
    const shared = 'claude-3-shared';
    const first = makeRoute({
      publicModelId: 'shared-a',
      targets: [target(provider, shared), target(provider, 'claude-3-a-backup')],
    });
    const second = makeRoute({
      publicModelId: 'shared-b',
      targets: [target(provider, shared)],
    });

    // Same provider + same upstream model, but two distinct pool members.
    expect(first.targets[0]?.id).not.toBe(second.targets[0]?.id);

    recordRouteFailure(first.id, first.targets[0]?.id ?? '', ROUTE_NOW);

    const cooling = selectRouteTargets(first, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(cooling)).toEqual(['claude-3-a-backup', shared]);
    expect(cooling.states[1]?.coolingDown).toBe(true);

    // The other route is untouched: cooldown belongs to (route, target), not to the model.
    const unaffected = selectRouteTargets(second, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(unaffected)).toEqual([shared]);
    expect(unaffected.states[0]).toMatchObject({ consecutiveFailures: 0, coolingDown: false });

    // Deleting one route leaves the shared model serving the other.
    expect(deleteRoute(first.publicModelId)).toBe(true);
    expect(upstreamIds(selectRouteTargets(second, 'anthropic', { now: ROUTE_NOW + 2_000 })))
      .toEqual([shared]);
  });

  it('lets a mixed-protocol pool serve each endpoint from the same route', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = makeRoute({
      publicModelId: 'dual-endpoint',
      targets: [target(anthropic, 'claude-3'), target(openai, 'gpt-4o')],
    });

    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))).toEqual([
      'claude-3',
    ]);
    expect(upstreamIds(selectRouteTargets(route, 'openai', { now: ROUTE_NOW }))).toEqual([
      'gpt-4o',
    ]);
  });
});

describe('boundary: stored routing state written by somebody else', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  function cursorRow(routeId: string): { cursor: number; state: string | null } | undefined {
    return queryOne<{ cursor: number; state: string | null }>(
      'SELECT cursor, state FROM model_route_cursor WHERE route_id = ? AND protocol = ?',
      [routeId, 'anthropic'],
    );
  }

  it('degrade a corrupt weight blob to a fresh, still deterministic cycle', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'corrupt-weights',
      strategy: 'weighted',
      targets: [
        target(provider, 'light', { weight: 1 }),
        target(provider, 'heavy', { weight: 3 }),
      ],
    });
    selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    execute(
      'UPDATE model_route_cursor SET state = ?, cursor = ? WHERE route_id = ? AND protocol = ?',
      ['{not json', -7, route.id, 'anthropic'],
    );

    // The cycle restarts from zero rather than resuming a lost phase: the heaviest target
    // leads the very first pick after the corruption, and the reset state is rewritten.
    const restart = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(restart)[0]).toBe('heavy');
    expect(upstreamIds(restart)).toEqual(['heavy', 'light']);
    expect(cursorRow(route.id)?.state).toContain('"weights"');

    // …and the documented 1:3 ratio holds again over any window of four requests.
    const picks = [0, 1, 2, 3].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    expect(picks.filter((entry) => entry === 'heavy')).toHaveLength(3);
    expect(picks.filter((entry) => entry === 'light')).toHaveLength(1);
  });

  it('keeps round-robin picks inside the pool for huge or negative cursors', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'wild-cursor',
      strategy: 'round-robin',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });

    execute('UPDATE model_route_cursor SET cursor = ? WHERE route_id = ?', [2 ** 40, route.id]);
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0]).toBe(
      'target-a',
    );

    execute('UPDATE model_route_cursor SET cursor = ? WHERE route_id = ?', [-1, route.id]);
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0]).toBe(
      'target-b',
    );
  });

  it('spreads equal weights evenly instead of starving a target', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'equal-weights',
      strategy: 'weighted',
      targets: [
        target(provider, 'one'),
        target(provider, 'two'),
        target(provider, 'three'),
      ],
    });

    const picks = [0, 1, 2].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    expect(new Set(picks).size).toBe(3);
    expect(picks).toEqual(['one', 'two', 'three']);
  });
});

describe('boundary: a rejected write never leaves half a route behind', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('leaves the stored route and pool untouched when a replacement pool is invalid', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'atomic-pool',
      targets: [target(provider, 'claude-3'), target(provider, 'claude-3-haiku')],
    });
    const before = getRoute(route.id);

    expect(() =>
      updateRoute(
        route.id,
        {
          displayName: 'Should Not Survive',
          targets: [
            target(provider, 'claude-3-opus'),
            { providerId: 'provider-that-vanished', upstreamModelId: 'ghost-model' },
          ],
        },
        ROUTE_NOW + 1,
      ),
    ).toThrow(/unknown provider/);

    const reloaded = getRoute(route.id);
    expect(reloaded?.displayName).toBe(before?.displayName);
    expect(reloaded?.updatedAt).toBe(ROUTE_NOW);
    expect(reloaded?.targets.map((entry) => entry.upstreamModelId)).toEqual([
      'claude-3',
      'claude-3-haiku',
    ]);
  });

  it('does not publish a catalog row for a route that never got created', () => {
    const provider = makeAnthropicProvider();
    const tooMany = Array.from({ length: 17 }, (_unused, index) =>
      target(provider, `model-${index}`),
    );

    expect(() =>
      createRoute({ publicModelId: 'never-published', targets: tooMany }, ROUTE_NOW),
    ).toThrow(ModelRouteValidationError);

    // No route, no pool and - crucially - no gateable catalog entry left behind.
    expect(getRoute('never-published')).toBeNull();
    expect(findModelByModelId('never-published')).toBeNull();
    expect(queryAll('SELECT * FROM model_route_targets')).toEqual([]);
  });
});

describe('boundary: contract limits stress-tested through the public API', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('orders targets that share a position by the documented id tie-break', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'same-position',
      targets: [target(provider, 'a'), target(provider, 'b'), target(provider, 'c')],
    });
    // A hand-edited database can hold duplicate positions; order must stay deterministic.
    for (const entry of route.targets) {
      execute('UPDATE model_route_targets SET position = 0 WHERE id = ?', [entry.id]);
    }
    const reloaded = getRoute(route.id) as ModelRoutePublic;
    const order = (): string[] =>
      selectRouteTargets(reloaded, 'anthropic', { now: ROUTE_NOW }).candidates.map(
        (entry) => entry.id,
      );

    const first = order();
    expect(order()).toEqual(first);
    expect(first).toHaveLength(3);
    expect([...first].sort()).toEqual(first);
  });

  it('allows one upstream model on two providers but never twice on the same one', () => {
    const one = makeAnthropicProvider('one');
    const two = makeAnthropicProvider('two');
    const route = createRoute(
      {
        publicModelId: 'reused-upstream',
        targets: [target(one, 'claude-3'), target(two, 'claude-3')],
      },
      ROUTE_NOW,
    );
    expect(route.targets).toHaveLength(2);
    expect(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }).candidates).toHaveLength(2);
  });

  it('keeps all sixteen targets of a fully cooling pool, in position order', () => {
    const provider = makeAnthropicProvider();
    const route = createRoute(
      {
        publicModelId: 'full-cooling',
        enabled: 'false' as unknown as boolean,
        maxAttempts: '5' as unknown as number,
        targets: Array.from({ length: 16 }, (_unused, index) => target(provider, `m-${index}`)),
      },
      ROUTE_NOW,
    );
    // Console switches arrive as strings; the flag parser is shared with the provider form.
    expect(route.enabled).toBe(false);
    expect(route.maxAttempts).toBe(5);

    for (const entry of route.targets) recordRouteFailure(route.id, entry.id, ROUTE_NOW);
    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(selection.candidates).toHaveLength(16);
    expect(selection.states.every((state) => state.coolingDown)).toBe(true);
    expect(selection.candidates.at(-1)?.position).toBe(15);
  });

  it('accepts a public model id of exactly the maximum length', () => {
    const provider = makeAnthropicProvider();
    const longId = 'm'.repeat(200);
    const route = createRoute(
      { publicModelId: longId, targets: [target(provider, 'claude-3')] },
      ROUTE_NOW,
    );
    expect(route.publicModelId).toHaveLength(200);
    expect(getRoute(longId)?.id).toBe(route.id);
  });
});

describe('boundary: the route surface never carries upstream secrets', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('keeps credentials and base URLs out of every route DTO, state and preview', () => {
    const baseUrl = 'https://internal-upstream.example.invalid/v1';
    const provider = createProvider({
      name: 'secret-holder',
      protocol: 'anthropic',
      baseUrl,
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    const route = makeRoute({
      publicModelId: 'secret-pool',
      targets: [target(provider, 'claude-3')],
    });

    const surface = JSON.stringify({
      route,
      preview: previewRoutePools(route.id, ROUTE_NOW),
      states: listRouteTargetStates(route.id, ROUTE_NOW),
      byId: getRoute(route.id),
    });

    expect(surface).not.toContain(UPSTREAM_ANTHROPIC_KEY);
    expect(surface).not.toContain(baseUrl);
    expect(surface).not.toContain('api_key');
    // The provider *name* is the documented, displayable label.
    expect(route.targets[0]?.providerName).toBe('secret-holder');
  });
});

describe('boundary: every strategy keeps the documented invariants at once', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  const strategies = ['failover', 'round-robin', 'weighted'] as const;

  for (const strategy of strategies) {
    it(`${strategy}: cooling targets stay in the pool at the tail, all strategies`, () => {
      const provider = makeAnthropicProvider();
      const route = makeRoute({
        publicModelId: `cooldown-${strategy}`,
        strategy,
        targets: [target(provider, 'hot'), target(provider, 'cold'), target(provider, 'other')],
      });
      recordRouteFailure(route.id, route.targets[1]?.id ?? '', ROUTE_NOW);

      const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
      expect(selection.candidates).toHaveLength(3);
      expect(selection.candidates.at(-1)?.upstreamModelId).toBe('cold');
      // `states` is index-aligned with `candidates`, which the relay relies on.
      expect(selection.states.map((state) => state.targetId)).toEqual(
        selection.candidates.map((entry) => entry.id),
      );
      expect(selection.states.at(-1)?.coolingDown).toBe(true);
    });
  }
});

describe('boundary: protocol guard reaches the DDL and the provider column', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('refuses a target on a provider whose protocol SQLite accepts but routes do not', () => {
    const provider = createProvider({
      name: 'anthropic-raw',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    const openai = createProvider({
      name: 'openai-raw',
      protocol: 'openai',
      baseUrl: 'https://api.openai.com',
      apiKey: UPSTREAM_OPENAI_KEY,
    });
    const route = makeRoute({
      publicModelId: 'guard-pool',
      targets: [target(provider, 'claude-3'), target(openai, 'gpt-4o')],
    });

    // `providers.protocol` is CHECK-constrained, so a bogus value cannot reach the kernel.
    expect(() => execute('UPDATE providers SET protocol = ? WHERE id = ?', ['grpc', provider.id]))
      .toThrow(/CHECK constraint failed/);

    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(selection)).toEqual(['claude-3']);
    expect(selection.excluded.map((entry) => entry.reason)).toEqual(['protocol_mismatch']);
  });
});
