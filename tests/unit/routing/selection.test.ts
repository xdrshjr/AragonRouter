import { beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import {
  findRouteByPublicModelId,
  getRoute,
  previewRoute,
  previewRoutePools,
  recordRouteFailure,
  selectRouteTargets,
} from '@/lib/model-routes';
import type { ModelRoutePublic, RouteTargetPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';
import {
  ROUTE_NOW,
  makeAnthropicProvider,
  makeOpenaiProvider,
  makeRoute,
  target,
} from './route-fixtures';

/**
 * C-ROUTE-CORE: the selection kernel.
 *
 * Every assertion here is deterministic: the clock is injected, the pool order comes
 * from `position`, and the rotation state lives in the database, so the same call
 * sequence always produces the same candidate list.
 */

beforeEach(() => {
  prepareTestEnv();
});

function upstreamIds(selection: { candidates: RouteTargetPublic[] }): string[] {
  return selection.candidates.map((entry) => entry.upstreamModelId);
}

/** Two anthropic targets (A, B) in a `failover` route. */
function failoverRoute(publicModelId = 'failover-pool'): ModelRoutePublic {
  const provider = makeAnthropicProvider();
  return makeRoute({
    publicModelId,
    targets: [target(provider, 'target-a'), target(provider, 'target-b')],
  });
}

describe('selectRouteTargets: failover', () => {
  it('follows position, not insertion order', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'position-pool',
      targets: [
        target(provider, 'target-a'),
        target(provider, 'target-b'),
        target(provider, 'target-c'),
      ],
    });
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))).toEqual([
      'target-a',
      'target-b',
      'target-c',
    ]);

    // Rewrite the priorities: the kernel must obey the column, not the insert order.
    const [first, , third] = route.targets;
    execute('UPDATE model_route_targets SET position = 2 WHERE id = ?', [first?.id ?? '']);
    execute('UPDATE model_route_targets SET position = 0 WHERE id = ?', [third?.id ?? '']);
    const rerouted = getRoute(route.id) as ModelRoutePublic;
    expect(upstreamIds(selectRouteTargets(rerouted, 'anthropic', { now: ROUTE_NOW }))).toEqual([
      'target-c',
      'target-b',
      'target-a',
    ]);
  });

  it('is stable across repeated calls (no hidden rotation)', () => {
    const route = failoverRoute();
    for (let round = 0; round < 3; round += 1) {
      expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))).toEqual([
        'target-a',
        'target-b',
      ]);
    }
  });

  it('exposes the failure budget and the strategy it applied', () => {
    const route = failoverRoute();
    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(selection.routeId).toBe(route.id);
    expect(selection.publicModelId).toBe('failover-pool');
    expect(selection.protocol).toBe('anthropic');
    expect(selection.strategy).toBe('failover');
    expect(selection.maxAttempts).toBe(2);
    expect(selection.states).toHaveLength(selection.candidates.length);
  });
});

describe('selectRouteTargets: round-robin', () => {
  it('rotates one step per request and wraps around', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'rr-pool',
      strategy: 'round-robin',
      targets: [
        target(provider, 'target-a'),
        target(provider, 'target-b'),
        target(provider, 'target-c'),
      ],
    });

    const picks = [0, 1, 2, 3, 4].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    expect(picks).toEqual(['target-a', 'target-b', 'target-c', 'target-a', 'target-b']);
  });

  it('keeps one cursor per protocol instead of sharing it', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = makeRoute({
      publicModelId: 'rr-mixed',
      strategy: 'round-robin',
      targets: [
        target(anthropic, 'a-1'),
        target(anthropic, 'a-2'),
        target(openai, 'o-1'),
        target(openai, 'o-2'),
      ],
    });

    const anthropicPicks = [0, 1, 2].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    expect(anthropicPicks).toEqual(['a-1', 'a-2', 'a-1']);

    // The openai pool never moved, so its first pick is still its first target.
    expect(upstreamIds(selectRouteTargets(route, 'openai', { now: ROUTE_NOW }))).toEqual([
      'o-1',
      'o-2',
    ]);
  });

  it('does not rotate when the caller peeks with advanceCursor: false', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'rr-peek',
      strategy: 'round-robin',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    for (let peek = 0; peek < 3; peek += 1) {
      const selection = selectRouteTargets(route, 'anthropic', {
        now: ROUTE_NOW,
        advanceCursor: false,
      });
      expect(upstreamIds(selection)[0]).toBe('target-a');
    }
    // The real call still starts where the peeks left the cursor.
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0]).toBe(
      'target-a',
    );
  });
});

describe('selectRouteTargets: weighted', () => {
  it('honours a 1:3 weight as exactly 1:3 over four consecutive requests', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'weighted-pool',
      strategy: 'weighted',
      targets: [
        target(provider, 'light', { weight: 1 }),
        target(provider, 'heavy', { weight: 3 }),
      ],
    });

    const picks = [0, 1, 2, 3].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    // Smooth weighted round-robin interleaves instead of clumping: heavy, light, heavy,
    // heavy. Three heavy picks and one light pick = the requested 1:3 ratio.
    expect(picks).toEqual(['heavy', 'light', 'heavy', 'heavy']);
    expect(picks.filter((id) => id === 'heavy')).toHaveLength(3);
    expect(picks.filter((id) => id === 'light')).toHaveLength(1);

    // The next window of four repeats the same distribution.
    const second = [0, 1, 2, 3].map(
      () => upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0],
    );
    expect(second.filter((id) => id === 'heavy')).toHaveLength(3);
    expect(second.filter((id) => id === 'light')).toHaveLength(1);
  });

  it('still offers every healthy target as a fallback, in weight order behind the pick', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'weighted-fallback',
      strategy: 'weighted',
      targets: [
        target(provider, 'light', { weight: 1 }),
        target(provider, 'heavy', { weight: 3 }),
      ],
    });
    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(selection).sort()).toEqual(['heavy', 'light']);
  });
});

describe('selectRouteTargets: exclusions', () => {
  it('excludes a disabled target but keeps it visible in the pool', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'disabled-target',
      targets: [
        target(provider, 'target-a', { enabled: false }),
        target(provider, 'target-b'),
      ],
    });
    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });

    expect(upstreamIds(selection)).toEqual(['target-b']);
    expect(selection.excluded).toHaveLength(1);
    expect(selection.excluded[0]).toMatchObject({
      upstreamModelId: 'target-a',
      reason: 'target_disabled',
      providerId: provider.id,
    });
    expect(selection.excluded[0]?.message).toMatch(/switched off/);
  });

  it('excludes the targets of a disabled provider', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'disabled-provider',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    execute('UPDATE providers SET enabled = 0 WHERE id = ?', [provider.id]);

    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(selection.candidates).toHaveLength(0);
    expect(selection.excluded.map((entry) => entry.reason)).toEqual([
      'provider_disabled',
      'provider_disabled',
    ]);
  });

  it('excludes a target whose provider speaks the other protocol', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = makeRoute({
      publicModelId: 'protocol-boundary',
      targets: [target(anthropic, 'claude-3'), target(openai, 'gpt-4o')],
    });

    const forAnthropic = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(forAnthropic)).toEqual(['claude-3']);
    expect(forAnthropic.excluded).toHaveLength(1);
    expect(forAnthropic.excluded[0]).toMatchObject({
      upstreamModelId: 'gpt-4o',
      reason: 'protocol_mismatch',
      protocol: 'openai',
    });
    expect(forAnthropic.excluded[0]?.message).toContain('provider speaks openai');

    const forOpenai = selectRouteTargets(route, 'openai', { now: ROUTE_NOW });
    expect(upstreamIds(forOpenai)).toEqual(['gpt-4o']);
    expect(forOpenai.excluded[0]?.reason).toBe('protocol_mismatch');
  });

  it('reports a target whose provider row is gone instead of failing', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'ghost-provider',
      targets: [target(provider, 'target-a')],
    });
    // A DTO built by hand (or read from a database written before the FK existed).
    const withGhost: ModelRoutePublic = {
      ...route,
      targets: [
        ...route.targets,
        {
          id: 'ghost-target',
          providerId: 'provider-that-vanished',
          providerName: 'ghost',
          protocol: 'anthropic',
          upstreamModelId: 'ghost-model',
          weight: 1,
          enabled: true,
          position: 5,
        },
      ],
    };
    const selection = selectRouteTargets(withGhost, 'anthropic', { now: ROUTE_NOW });
    expect(upstreamIds(selection)).toEqual(['target-a']);
    expect(selection.excluded[0]).toMatchObject({
      targetId: 'ghost-target',
      reason: 'provider_missing',
    });
  });
});

describe('selectRouteTargets: cooldown reorders instead of removing', () => {
  it('moves a cooling target to the tail and restores it once the window expires', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'cooldown-order',
      targets: [target(provider, 'primary'), target(provider, 'backup')],
    });
    const primaryId = route.targets[0]?.id ?? '';
    recordRouteFailure(route.id, primaryId, ROUTE_NOW);

    const cooling = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(cooling)).toEqual(['backup', 'primary']);
    expect(cooling.states.map((state) => state.coolingDown)).toEqual([false, true]);
    expect(cooling.states[1]?.cooldownUntil).toBe(ROUTE_NOW + 30_000);

    const recovered = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 30_001 });
    expect(upstreamIds(recovered)).toEqual(['primary', 'backup']);
    expect(recovered.states.every((state) => !state.coolingDown)).toBe(true);
  });

  it('keeps every target when the whole pool is cooling', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'cooldown-all',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    for (const entry of route.targets) recordRouteFailure(route.id, entry.id, ROUTE_NOW);

    const selection = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(selection)).toEqual(['target-a', 'target-b']);
    expect(selection.states.every((state) => state.coolingDown)).toBe(true);
  });

  it('appends cooling targets to the tail of a round-robin rotation too', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'cooldown-rr',
      strategy: 'round-robin',
      targets: [
        target(provider, 'target-a'),
        target(provider, 'target-b'),
        target(provider, 'target-c'),
      ],
    });
    recordRouteFailure(route.id, route.targets[1]?.id ?? '', ROUTE_NOW);

    const first = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(first)).toEqual(['target-a', 'target-c', 'target-b']);
    const second = selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW + 1_000 });
    expect(upstreamIds(second)).toEqual(['target-c', 'target-a', 'target-b']);
  });
});

describe('preview', () => {
  it('never moves the rotation cursor', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'preview-rr',
      strategy: 'round-robin',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    for (let peek = 0; peek < 3; peek += 1) {
      const preview = previewRoute(route.id, 'anthropic', { now: ROUTE_NOW });
      expect(preview && upstreamIds(preview)[0]).toBe('target-a');
    }
    expect(upstreamIds(selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW }))[0]).toBe(
      'target-a',
    );
  });

  it('lists the targets that are unavailable because of the protocol', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = makeRoute({
      publicModelId: 'preview-protocols',
      targets: [target(anthropic, 'claude-3'), target(openai, 'gpt-4o')],
    });

    const preview = previewRoute(route.publicModelId, 'anthropic', { now: ROUTE_NOW });
    expect(preview?.candidates.map((entry) => entry.upstreamModelId)).toEqual(['claude-3']);
    expect(preview?.excluded.map((entry) => entry.reason)).toEqual(['protocol_mismatch']);
  });

  it('returns null for an unknown route and rejects an unknown protocol', () => {
    expect(previewRoute('nope', 'anthropic')).toBeNull();
    expect(() => previewRoute('nope', 'grpc' as never)).toThrow(/must be 'anthropic' or 'openai'/);
  });

  it('previews both protocol pools at once and includes disabled routes', () => {
    const anthropic = makeAnthropicProvider();
    const openai = makeOpenaiProvider();
    const route = makeRoute({
      publicModelId: 'preview-both',
      enabled: false,
      targets: [target(anthropic, 'claude-3'), target(openai, 'gpt-4o')],
    });

    const preview = previewRoutePools(route.id, ROUTE_NOW);
    expect(preview?.route.enabled).toBe(false);
    expect(preview?.anthropic.candidates.map((entry) => entry.upstreamModelId)).toEqual([
      'claude-3',
    ]);
    expect(preview?.openai.candidates.map((entry) => entry.upstreamModelId)).toEqual(['gpt-4o']);
    expect(previewRoutePools('missing', ROUTE_NOW)).toBeNull();
  });

  it('resolves the same route the relay would resolve', () => {
    const provider = makeAnthropicProvider();
    makeRoute({
      publicModelId: 'relay-lookup',
      targets: [target(provider, 'claude-3')],
    });
    const route = findRouteByPublicModelId('relay-lookup');
    expect(route).not.toBeNull();
    const selection = selectRouteTargets(route as ModelRoutePublic, 'anthropic', {
      now: ROUTE_NOW,
    });
    expect(selection.candidates[0]?.upstreamModelId).toBe('claude-3');
    expect(selection.candidates[0]?.providerId).toBe(provider.id);
  });
});
