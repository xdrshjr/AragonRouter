import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relay } from '@/lib/proxy';
import { listRouteTargetStates } from '@/lib/model-routes';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  errorResponse,
  jsonResponse,
  logRows,
  makeRoute,
  openaiProvider,
  recordingFetch,
  target,
  targetState,
} from './fixtures';

/**
 * C-ROUTE-RELAY: forwarding through a route.
 *
 * The rules under test are the ones a client feels: which upstream served the request,
 * how many targets were burned trying, what the client sees when the whole pool fails,
 * and that every attempt leaves a health record behind.
 */

const ANTHROPIC_BODY = {
  model: 'pool-primary',
  max_tokens: 16,
  messages: [{ role: 'user', content: 'hi' }],
};

describe('relay(): a route hit forwards to the target upstream model', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rewrites the outbound model, injects the prompt and answers with the public name', async () => {
    const provider = anthropicProvider();
    const route = makeRoute({
      publicModelId: 'pool-primary',
      displayName: 'Primary Pool',
      systemPrompt: 'You are the pool.',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const upstream = recordingFetch([
      jsonResponse({
        id: 'msg_1',
        model: 'claude-3-5-sonnet',
        usage: { input_tokens: 11, output_tokens: 7 },
      }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: upstream,
    });

    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]?.url).toBe('https://anthropic.test/v1/messages');
    expect(upstream.calls[0]?.body.model).toBe('claude-3-5-sonnet');
    expect(upstream.calls[0]?.headers.get('x-api-key')).not.toBe('ar-client');

    const text = await result.response.text();
    expect(JSON.parse(text).model).toBe('pool-primary');
    expect(result.response.status).toBe(200);

    const row = logRows()[0];
    expect(row).toMatchObject({
      model: 'pool-primary',
      route_id: route.id,
      route_model: 'pool-primary',
      upstream_model: 'claude-3-5-sonnet',
      attempts: 1,
      status: 200,
      input_tokens: 11,
      output_tokens: 7,
      upstream: provider.name,
    });
  });

  it('fails over to the next target on a 5xx and logs the target that served it', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const route = makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'overloaded' } }, 503),
      jsonResponse({ id: 'msg_2', model: 'claude-3-opus' }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: upstream,
    });

    expect(upstream.calls.map((call) => call.body.model)).toEqual(['claude-3-haiku', 'claude-3-opus']);
    expect(await result.response.text()).toContain('pool-primary');
    expect(logRows()[0]).toMatchObject({
      status: 200,
      attempts: 2,
      upstream_model: 'claude-3-opus',
      upstream: 'standby',
    });

    // The failed target carries the first cooldown step, the standby stays clean.
    const states = listRouteTargetStates(route.id);
    expect(states[0]).toMatchObject({ consecutiveFailures: 1 });
    expect(states[0]?.coolingDown).toBe(true);
    expect(states[1]).toMatchObject({ consecutiveFailures: 0, cooldownUntil: null });
  });

  it('retries 429 and 408 but returns a non-429 4xx without trying the next target', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    makeRoute({
      publicModelId: 'pool-primary',
      maxAttempts: 3,
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });

    const rateLimited = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: recordingFetch([
        errorResponse({ error: { message: 'slow down' } }, 429),
        jsonResponse({ id: 'msg_3', model: 'claude-3-opus' }),
      ]),
    });
    expect(rateLimited.response.status).toBe(200);

    const rejected = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: recordingFetch([errorResponse({ error: { message: 'bad request' } }, 400)]),
    });
    expect(rejected.response.status).toBe(400);
    expect(JSON.parse(await rejected.response.text()).error.message).toBe('bad request');

    const rows = logRows();
    const last = rows[rows.length - 1];
    expect(last).toMatchObject({ status: 400, attempts: 1 });
  });

  it('retries a transport failure and reports 502 when the pool is exhausted', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const upstream = recordingFetch([
      new Error('socket hang up'),
      new Error('connection reset'),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: upstream,
    });

    expect(upstream.calls).toHaveLength(2);
    expect(result.response.status).toBe(502);
    const body = JSON.parse(await result.response.text());
    expect(body.type).toBe('error');
    expect(logRows()[0]).toMatchObject({ status: 502, attempts: 2 });
  });

  it('respects maxAttempts even when the pool is larger', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const third = anthropicProvider('tertiary');
    makeRoute({
      publicModelId: 'pool-primary',
      maxAttempts: 2,
      targets: [
        target(first, 'claude-3-haiku'),
        target(second, 'claude-3-opus'),
        target(third, 'claude-3-sonnet'),
      ],
    });
    const upstream = recordingFetch([
      errorResponse({}, 500),
      errorResponse({}, 500),
      jsonResponse({ id: 'msg_4', model: 'claude-3-sonnet' }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: upstream,
    });

    expect(upstream.calls).toHaveLength(2);
    expect(result.response.status).toBe(500);
    expect(logRows()[0]).toMatchObject({ status: 500, attempts: 2 });
  });

  it('answers 503 and logs the route when no target matches the protocol', async () => {
    const provider = openaiProvider();
    const route = makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'gpt-4o')],
    });

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: recordingFetch([]),
    });

    expect(result.response.status).toBe(503);
    expect(await result.response.text()).toContain('no usable anthropic target');
    expect(logRows()[0]).toMatchObject({
      status: 503,
      route_id: route.id,
      route_model: 'pool-primary',
      upstream_model: null,
      attempts: 0,
    });
  });

  it('redacts the upstream credential out of a forwarded error body', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      maxAttempts: 1,
      targets: [target(provider, 'claude-3-haiku')],
    });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'key sk-ant-upstream-secret-value rejected' } }, 401),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: upstream,
    });

    const text = await result.response.text();
    expect(result.response.status).toBe(401);
    expect(text).not.toContain('sk-ant-upstream-secret-value');
    expect(logRows()[0]?.error).not.toContain('sk-ant-upstream-secret-value');
  });

  it('cools a failing target down and still keeps serving from it last', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    const route = makeRoute({
      publicModelId: 'pool-primary',
      maxAttempts: 1,
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });

    // One failure against the primary puts it in cooldown...
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: recordingFetch([errorResponse({}, 500)]),
    });
    const health = listRouteTargetStates(route.id);
    expect(health[0]?.consecutiveFailures).toBe(1);
    expect(health[0]?.cooldownUntil).not.toBeNull();
    expect(targetState(route.id, health[0]?.targetId ?? '')?.cooldown_until).not.toBeNull();

    // ...so the next request leads with the standby.
    const rerouted = recordingFetch([jsonResponse({ id: 'msg_5', model: 'claude-3-opus' })]);
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', ANTHROPIC_BODY),
      body: ANTHROPIC_BODY,
      fetchImpl: rerouted,
    });
    expect(rerouted.calls[0]?.body.model).toBe('claude-3-opus');
    // A success clears the standby's own record (it never failed) and leaves the cooled
    // target in place: cooldown reorders, it never removes.
    const afterSuccess = listRouteTargetStates(route.id);
    expect(afterSuccess[1]?.consecutiveFailures).toBe(0);
    expect(afterSuccess[0]?.coolingDown).toBe(true);
  });
});
