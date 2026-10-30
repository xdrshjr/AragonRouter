import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll } from '@/lib/db';
import { listRouteTargetStates, recordRouteOutcome, ROUTE_COOLDOWN_STEPS_MS } from '@/lib/model-routes';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  errorResponse,
  jsonResponse,
  makeRoute,
  recordingFetch,
  target,
} from './fixtures';

/**
 * C-ROUTE-RELAY x C-ROUTE-CORE: what the relay owes the health table.
 *
 * The acceptance rule is "every attempt writes `recordRouteOutcome`", which is only
 * observable across the package boundary: the relay decides how many targets to burn, the
 * routing kernel decides what a failure means. These tests read the stored health rows,
 * so a relay that retried without recording - or recorded a target it never called -
 * fails here.
 */

const BODY = {
  model: 'pool-health',
  max_tokens: 8,
  messages: [{ role: 'user', content: 'hi' }],
};

/** One relay call against a route, with the given upstream answers in order. */
async function callRoute(queue: Array<Response | Error>): Promise<Response> {
  const result = await relay({
    protocol: 'anthropic',
    request: clientRequest('anthropic', BODY),
    body: BODY,
    fetchImpl: recordingFetch(queue),
  });
  return result.response;
}

/** Every stored health row of one route. */
function stateRows(routeId: string): Array<Record<string, unknown>> {
  return queryAll<Record<string, unknown>>(
    'SELECT * FROM model_route_state WHERE route_id = ? ORDER BY target_id ASC',
    [routeId],
  );
}

describe('relay(): health bookkeeping per attempt', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retries a 408 timeout like a 5xx and records both attempts', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const route = makeRoute({
      publicModelId: 'pool-health',
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'request timeout' } }, 408),
      jsonResponse({ id: 'm', model: 'claude-3-opus' }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY),
      body: BODY,
      fetchImpl: upstream,
    });

    expect(result.response.status).toBe(200);
    expect(upstream.calls.map((call) => call.body.model)).toEqual([
      'claude-3-haiku',
      'claude-3-opus',
    ]);
    const states = listRouteTargetStates(route.id);
    expect(states[0]).toMatchObject({ consecutiveFailures: 1 });
    expect(states[0]?.coolingDown).toBe(true);
    expect(states[1]).toMatchObject({ consecutiveFailures: 0 });
  });

  it('records a failure for a 429 and still tries the next target', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const route = makeRoute({
      publicModelId: 'pool-health',
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'slow down' } }, 429),
      jsonResponse({ id: 'm', model: 'claude-3-opus' }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY),
      body: BODY,
      fetchImpl: upstream,
    });

    expect(result.response.status).toBe(200);
    expect(upstream.calls).toHaveLength(2);
    expect(listRouteTargetStates(route.id)[0]).toMatchObject({ consecutiveFailures: 1 });
  });

  it('records exactly one failure for a non-429 4xx and never touches the rest of the pool', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const route = makeRoute({
      publicModelId: 'pool-health',
      maxAttempts: 2,
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const upstream = recordingFetch([errorResponse({ error: { message: 'bad request' } }, 400)]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY),
      body: BODY,
      fetchImpl: upstream,
    });

    expect(result.response.status).toBe(400);
    expect(upstream.calls).toHaveLength(1);
    // Only the attempted target has a health row: an untried target must stay clean.
    const rows = stateRows(route.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ consecutive_failures: 1 });
    expect(listRouteTargetStates(route.id)[1]).toMatchObject({ consecutiveFailures: 0 });
  });

  it('escalates the cooldown 30s -> 2min -> 5min across three failing requests', async () => {
    // A one-member pool: cooldown reorders a pool, it never removes a member, so this is
    // the shape in which the same target keeps being attempted - which is what makes the
    // escalation observable from the relay side.
    const primary = anthropicProvider('primary');
    const route = makeRoute({
      publicModelId: 'pool-health',
      maxAttempts: 1,
      targets: [target(primary, 'claude-3-haiku')],
    });

    for (const expectedMs of ROUTE_COOLDOWN_STEPS_MS.slice(0, 3)) {
      const before = Date.now();
      const response = await callRoute([errorResponse({}, 500)]);
      const after = Date.now();
      expect(response.status).toBe(500);

      const [state] = stateRows(route.id);
      const cooldownUntil = Number(state?.cooldown_until);
      // The window is stamped from the relay's own clock, so it must sit inside the
      // [before, after] bracket widened by the documented step - never a stale value.
      expect(cooldownUntil).toBeGreaterThanOrEqual(before + expectedMs);
      expect(cooldownUntil).toBeLessThanOrEqual(after + expectedMs);
      expect(Number(state?.consecutive_failures)).toBeGreaterThanOrEqual(1);
    }
    expect(listRouteTargetStates(route.id)[0]?.consecutiveFailures).toBe(3);
  });

  it('clears the failure streak of a target that finally serves the request', async () => {
    const provider = anthropicProvider();
    const route = makeRoute({
      publicModelId: 'pool-health',
      maxAttempts: 1,
      targets: [target(provider, 'claude-3-haiku')],
    });
    recordRouteOutcome({ routeId: route.id, targetId: route.targets[0]?.id ?? '', outcome: 'failure' });
    expect(listRouteTargetStates(route.id)[0]?.consecutiveFailures).toBe(1);

    const response = await callRoute([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]);
    expect(response.status).toBe(200);
    expect(listRouteTargetStates(route.id)[0]).toMatchObject({
      consecutiveFailures: 0,
      cooldownUntil: null,
      coolingDown: false,
    });
  });
});
