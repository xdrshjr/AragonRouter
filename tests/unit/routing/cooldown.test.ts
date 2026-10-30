import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import {
  ModelRouteValidationError,
  ROUTE_COOLDOWN_FIRST_MS,
  ROUTE_COOLDOWN_REPEAT_MS,
  ROUTE_COOLDOWN_SECOND_MS,
  getRoute,
  listRouteTargetStates,
  recordRouteFailure,
  recordRouteOutcome,
  recordRouteSuccess,
  resetRouteState,
  routeCooldownForFailures,
  selectRouteTargets,
  updateRoute,
} from '@/lib/model-routes';
import type { ModelRoutePublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';
import { ROUTE_NOW, makeAnthropicProvider, makeRoute, target } from './route-fixtures';

/**
 * C-ROUTE-CORE: failure counting and the escalating cooldown.
 *
 * The clock is always injected, so the three documented steps (30s / 2min / 5min) are
 * asserted exactly instead of being approximated by sleeping.
 */

beforeEach(() => {
  prepareTestEnv();
});

function routeWithTwoTargets(publicModelId = 'cooldown-pool'): ModelRoutePublic {
  const provider = makeAnthropicProvider();
  return makeRoute({
    publicModelId,
    targets: [target(provider, 'target-a'), target(provider, 'target-b')],
  });
}

describe('recordRouteOutcome: escalating cooldown', () => {
  it('uses 30s, then 2min, then 5min for consecutive failures', () => {
    const route = routeWithTwoTargets();
    const targetId = route.targets[0]?.id ?? '';

    const first = recordRouteFailure(route.id, targetId, ROUTE_NOW);
    expect(first).toMatchObject({
      targetId,
      consecutiveFailures: 1,
      cooldownUntil: ROUTE_NOW + ROUTE_COOLDOWN_FIRST_MS,
      coolingDown: true,
      lastFailureAt: ROUTE_NOW,
    });

    const secondAt = ROUTE_NOW + 40_000;
    const second = recordRouteFailure(route.id, targetId, secondAt);
    expect(second).toMatchObject({
      consecutiveFailures: 2,
      cooldownUntil: secondAt + ROUTE_COOLDOWN_SECOND_MS,
    });

    const thirdAt = ROUTE_NOW + 200_000;
    const third = recordRouteFailure(route.id, targetId, thirdAt);
    expect(third).toMatchObject({
      consecutiveFailures: 3,
      cooldownUntil: thirdAt + ROUTE_COOLDOWN_REPEAT_MS,
    });

    // The window is capped, so a long outage does not push the target out forever.
    const fourthAt = ROUTE_NOW + 500_000;
    const fourth = recordRouteFailure(route.id, targetId, fourthAt);
    expect(fourth).toMatchObject({
      consecutiveFailures: 4,
      cooldownUntil: fourthAt + ROUTE_COOLDOWN_REPEAT_MS,
    });
  });

  it('keeps the escalation ladder as the published constants', () => {
    expect(routeCooldownForFailures(1)).toBe(ROUTE_COOLDOWN_FIRST_MS);
    expect(ROUTE_COOLDOWN_FIRST_MS).toBe(30_000);
    expect(ROUTE_COOLDOWN_SECOND_MS).toBe(120_000);
    expect(ROUTE_COOLDOWN_REPEAT_MS).toBe(300_000);
  });

  it('clears the counter and the cooldown on one success', () => {
    const route = routeWithTwoTargets();
    const targetId = route.targets[0]?.id ?? '';
    recordRouteFailure(route.id, targetId, ROUTE_NOW);
    recordRouteFailure(route.id, targetId, ROUTE_NOW + 1);
    const recoveredAt = ROUTE_NOW + 10_000;

    const success = recordRouteSuccess(route.id, targetId, recoveredAt);
    expect(success).toMatchObject({
      consecutiveFailures: 0,
      cooldownUntil: null,
      coolingDown: false,
      lastSuccessAt: recoveredAt,
    });
    // The failure history is not erased from the row: the console still shows the time.
    expect(success?.lastFailureAt).toBe(ROUTE_NOW + 1);

    // Back to a healthy pool: the target leads again.
    const selection = selectRouteTargets(route, 'anthropic', { now: recoveredAt });
    expect(selection.candidates[0]?.id).toBe(targetId);

    // …and the next failure starts again at the 30s step.
    const afterRecovery = recordRouteFailure(route.id, targetId, recoveredAt + 1);
    expect(afterRecovery).toMatchObject({
      consecutiveFailures: 1,
      cooldownUntil: recoveredAt + 1 + ROUTE_COOLDOWN_FIRST_MS,
    });
  });

  it('accepts the clock through the input object as well', () => {
    const route = routeWithTwoTargets();
    const targetId = route.targets[0]?.id ?? '';
    const state = recordRouteOutcome({
      routeId: route.id,
      targetId,
      outcome: 'failure',
      now: ROUTE_NOW + 7,
    });
    expect(state).toMatchObject({
      consecutiveFailures: 1,
      cooldownUntil: ROUTE_NOW + 7 + ROUTE_COOLDOWN_FIRST_MS,
      lastFailureAt: ROUTE_NOW + 7,
    });
    // The second argument still wins over the field, which keeps call sites explicit.
    const overridden = recordRouteOutcome(
      { routeId: route.id, targetId, outcome: 'failure', now: ROUTE_NOW },
      ROUTE_NOW + 9,
    );
    expect(overridden?.lastFailureAt).toBe(ROUTE_NOW + 9);
  });

  it('persists the state per target, not per route', () => {
    const route = routeWithTwoTargets();
    const [first, second] = route.targets;
    recordRouteFailure(route.id, first?.id ?? '', ROUTE_NOW);
    recordRouteFailure(route.id, second?.id ?? '', ROUTE_NOW);

    const states = listRouteTargetStates(route.id, ROUTE_NOW + 1);
    expect(states.map((state) => state.targetId)).toEqual([first?.id, second?.id]);
    expect(states.every((state) => state.consecutiveFailures === 1)).toBe(true);

    recordRouteSuccess(route.id, second?.id ?? '', ROUTE_NOW + 2);
    const afterRecovery = listRouteTargetStates(route.id, ROUTE_NOW + 3);
    expect(afterRecovery[0]?.coolingDown).toBe(true);
    expect(afterRecovery[1]).toMatchObject({ consecutiveFailures: 0, coolingDown: false });
  });

  it('reports healthy defaults for a target that never failed', () => {
    const route = routeWithTwoTargets();
    const states = listRouteTargetStates(route.publicModelId, ROUTE_NOW);
    expect(states).toHaveLength(2);
    for (const state of states) {
      expect(state).toMatchObject({
        consecutiveFailures: 0,
        cooldownUntil: null,
        coolingDown: false,
        lastFailureAt: null,
        lastSuccessAt: null,
      });
    }
    expect(listRouteTargetStates('no-such-route', ROUTE_NOW)).toEqual([]);
  });
});

describe('recordRouteOutcome: hostile input', () => {
  it('ignores an unknown target or route instead of failing a request', () => {
    const route = routeWithTwoTargets();
    expect(recordRouteFailure(route.id, 'no-such-target', ROUTE_NOW)).toBeNull();
    expect(recordRouteFailure('no-such-route', route.targets[0]?.id ?? '', ROUTE_NOW)).toBeNull();
    // A target of *another* route must not be writable through this route id.
    const other = routeWithTwoTargets('cooldown-pool-2');
    expect(recordRouteFailure(other.id, route.targets[0]?.id ?? '', ROUTE_NOW)).toBeNull();
    expect(queryAll('SELECT * FROM model_route_state')).toHaveLength(0);
  });

  it('rejects an outcome that is neither success nor failure', () => {
    const route = routeWithTwoTargets();
    const targetId = route.targets[0]?.id ?? '';
    expect(() =>
      recordRouteOutcome({ routeId: route.id, targetId, outcome: 'timeout' as never }),
    ).toThrow(ModelRouteValidationError);
    expect(() =>
      recordRouteOutcome({ routeId: route.id, targetId, outcome: 'degraded' as never }),
    ).toThrow(/success/);
  });

  it('drops the health of a target that a pool replacement removed', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'replaced-health',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    const droppedId = route.targets[0]?.id ?? '';
    recordRouteFailure(route.id, droppedId, ROUTE_NOW);

    // The route keeps only target-b; target-a's state row goes away with the target.
    const updated = updateRoute(
      route.id,
      { targets: [target(provider, 'target-b')] },
      ROUTE_NOW + 1,
    );
    expect(updated?.targets.map((entry) => entry.upstreamModelId)).toEqual(['target-b']);
    expect(getRoute(route.id)?.targets).toHaveLength(1);
    expect(queryOne('SELECT * FROM model_route_state WHERE target_id = ?', [droppedId])).toBe(
      undefined,
    );
  });
});

describe('resetRouteState', () => {
  it('clears the cooldowns, the counters and the rotation cursor of one route', () => {
    const provider = makeAnthropicProvider();
    const route = makeRoute({
      publicModelId: 'reset-pool',
      strategy: 'round-robin',
      targets: [target(provider, 'target-a'), target(provider, 'target-b')],
    });
    recordRouteFailure(route.id, route.targets[0]?.id ?? '', ROUTE_NOW);
    selectRouteTargets(route, 'anthropic', { now: ROUTE_NOW });
    expect(queryAll('SELECT * FROM model_route_state')).toHaveLength(1);

    expect(resetRouteState(route.id)).toBe(2);
    expect(queryAll('SELECT * FROM model_route_state')).toEqual([]);
    expect(queryAll('SELECT * FROM model_route_cursor')).toEqual([]);
    expect(listRouteTargetStates(route.id, ROUTE_NOW)[0]?.coolingDown).toBe(false);
    expect(resetRouteState('missing')).toBe(0);
  });
});
