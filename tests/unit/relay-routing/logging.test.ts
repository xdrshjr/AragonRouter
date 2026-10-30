import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryOne } from '@/lib/db';
import { insertRequestLog, listRequestLogs } from '@/lib/logs';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  errorResponse,
  jsonResponse,
  logRows,
  makeRoute,
  recordingFetch,
  target,
} from './fixtures';

/**
 * C-RELAY-LOG: the routing columns of `request_logs`.
 *
 * The row is the only durable record of what a routed request did, so the four new
 * columns are pinned on both sides: what the relay writes, and what the reader returns.
 * The backwards-compatibility half matters just as much - a row that was not written by
 * the relay keeps the exact DTO it always had.
 */

const BODY = {
  model: 'pool-logged',
  max_tokens: 8,
  messages: [{ role: 'user', content: 'hi' }],
};

describe('insertRequestLog: the additive routing columns', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('keeps the four columns NULL when the caller reports no routing', () => {
    const id = insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'claude-3',
      status: 200,
      latencyMs: 5,
    });
    const row = queryOne<Record<string, unknown>>('SELECT * FROM request_logs WHERE id = ?', [id]);
    expect(row).toMatchObject({
      route_id: null,
      route_model: null,
      upstream_model: null,
      attempts: null,
    });

    // and the DTO keeps the exact shape it always had.
    const listed = listRequestLogs({ limit: 1 });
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
  });

  it('stores and clips every routing field it is given', () => {
    const id = insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'pool-logged',
      status: 200,
      latencyMs: 9,
      routeId: 'route-1',
      routeModel: 'pool-logged',
      upstreamModel: 'claude-3',
      attempts: 3,
    });
    const row = queryOne<Record<string, unknown>>('SELECT * FROM request_logs WHERE id = ?', [id]);
    expect(row).toMatchObject({
      route_id: 'route-1',
      route_model: 'pool-logged',
      upstream_model: 'claude-3',
      attempts: 3,
    });

    const listed = listRequestLogs({ limit: 1 });
    expect(listed.data[0]).toMatchObject({
      routeId: 'route-1',
      routeModel: 'pool-logged',
      upstreamModel: 'claude-3',
      attempts: 3,
    });
  });
});

describe('relay(): what a routed request writes', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the route columns for a served request', async () => {
    const provider = anthropicProvider();
    const route = makeRoute({
      publicModelId: 'pool-logged',
      targets: [target(provider, 'claude-3-haiku')],
    });
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY, {}),
      body: BODY,
      fetchImpl: recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]),
    });

    const rows = logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      route_id: route.id,
      route_model: 'pool-logged',
      upstream_model: 'claude-3-haiku',
      attempts: 1,
    });
    // The public name is what the console groups by; the real model is a separate column.
    expect(rows[0]?.model).toBe('pool-logged');
  });

  it('counts every attempt of a failover in the same single row', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    makeRoute({
      publicModelId: 'pool-logged',
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });

    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY),
      body: BODY,
      fetchImpl: recordingFetch([
        errorResponse({}, 500),
        jsonResponse({ id: 'm', model: 'claude-3-opus' }),
      ]),
    });

    // Both targets were tried, and the row says so once: one request, one row, two
    // attempts, and the upstream model of the target that actually answered.
    const rows = logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ attempts: 2, upstream_model: 'claude-3-opus', status: 200 });
  });

  it('keeps the routing columns empty on the plain (no route) path', async () => {
    const provider = anthropicProvider();
    const body = { model: 'claude-3-haiku', max_tokens: 8, messages: [] };
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]),
    });

    const rows = logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      route_id: null,
      route_model: null,
      upstream_model: null,
      upstream: provider.name,
    });
    // The plain path still states how many upstream calls it made.
    expect(rows[0]?.attempts).toBe(1);
    expect(listRequestLogs({ limit: 1 }).data[0]?.routeId).toBeUndefined();
  });

  it('records a routing audit row that survives its route being deleted', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-logged',
      targets: [target(provider, 'claude-3-haiku')],
    });
    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', BODY),
      body: BODY,
      fetchImpl: recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]),
    });

    const { deleteRoute } = await import('@/lib/model-routes');
    const row = logRows()[0];
    deleteRoute(String(row?.route_id));

    const after = logRows();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      route_model: 'pool-logged',
      upstream_model: 'claude-3-haiku',
      attempts: 1,
    });
  });
});
