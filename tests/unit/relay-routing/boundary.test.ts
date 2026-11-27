import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import * as chatRoute from '@/app/api/v1/chat/completions/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import * as modelsRoute from '@/app/api/v1/models/route';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { setTierGrant } from '@/lib/model-catalog';
import { relay } from '@/lib/proxy';
import { computeStats } from '@/lib/stats';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
} from '../test-helpers';
import {
  anthropicProvider,
  jsonResponse,
  logRows,
  makeRoute,
  openaiProvider,
  recordingFetch,
  sseResponse,
  target,
} from './fixtures';

/**
 * C-ROUTE-RELAY across module boundaries.
 *
 * The suite next door pins `relay()` in isolation. This one drives the seams the work
 * package only *promises* to hold, through the real code on both sides:
 *
 *  - client entry point (`/api/v1/messages`, `/api/v1/chat/completions`) -> `relay()` ->
 *    route kernel -> upstream, so credential swapping, prompt injection, model rewriting
 *    and the log row are checked on the bytes a real client causes;
 *  - route catalog row -> tier matrix (`authorizeModelAccess`, `/api/v1/models`,
 *    `/api/me/models`), so the three surfaces can never disagree about who may use a
 *    public model name;
 *  - `request_logs` -> its two consumers (`/api/admin/logs`, `computeStats`), so a routed
 *    row reads back the way the console and the dashboard need it.
 */

const BASE = 'http://localhost';

interface ClientModelEntry {
  id: string;
  object: string;
  provider: string;
  display_name?: string;
}

/** One parsed log row as the admin endpoint returns it. */
interface AdminLogEntry {
  model: string | null;
  routeId?: string | null;
  routeModel?: string | null;
  upstreamModel?: string | null;
  attempts?: number | null;
}

/** A client request carrying a real `ar-` key, the way an SDK sends it. */
function clientRequest(
  path: string,
  key: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Request {
  return jsonRequest(`${BASE}${path}`, { headers: { 'x-api-key': key, ...headers }, body });
}

describe('entry point x relay: an anthropic route hit, end to end', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('swaps the credential, rewrites body and response, and logs one routed row', async () => {
    const provider = anthropicProvider('pool-a');
    const route = makeRoute({
      publicModelId: 'pool-edge',
      displayName: 'Edge Pool',
      systemPrompt: 'Route prompt.',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const key = createApiKey('edge-key', 'key-edge');
    const upstream = recordingFetch([
      jsonResponse({
        id: 'msg_edge',
        type: 'message',
        model: 'claude-3-5-sonnet',
        content: [],
        usage: { input_tokens: 5, output_tokens: 6 },
      }),
    ]);
    vi.stubGlobal('fetch', upstream);

    const response = await messagesRoute.POST(
      clientRequest('/api/v1/messages', key.key, {
        model: 'pool-edge',
        max_tokens: 8,
        system: 'client instruction',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    expect(response.status).toBe(200);
    const sent = upstream.calls[0];
    // The upstream is addressed with the target's real model and the operator's key, and
    // the client's `ar-` credential never leaves the gateway.
    expect(sent?.url).toBe('https://anthropic.test/v1/messages');
    expect(sent?.body).toMatchObject({ model: 'claude-3-5-sonnet', max_tokens: 8 });
    expect(sent?.headers.get('x-api-key')).not.toBe(key.key);

    const payload = await readJson<{ model: string }>(response);
    expect(payload.model).toBe('pool-edge');

    expect(logRows()[0]).toMatchObject({
      model: 'pool-edge',
      route_id: route.id,
      route_model: 'pool-edge',
      upstream_model: 'claude-3-5-sonnet',
      attempts: 1,
      status: 200,
      api_key_id: key.public.id,
      protocol: 'anthropic',
      path: '/v1/messages',
      input_tokens: 5,
      output_tokens: 6,
    });
  });

  it('streams an openai route hit with the system prompt unshifted and every chunk renamed', async () => {
    const provider = openaiProvider('pool-o');
    makeRoute({
      publicModelId: 'pool-openai-edge',
      systemPrompt: 'Be brief.',
      targets: [target(provider, 'gpt-4o')],
    });
    const key = createApiKey('edge-openai', 'key-openai-edge');
    const chunks = [
      'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","choices":[]}\n\n',
      'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","choices":[]}\n\n',
      'data: [DONE]\n\n',
    ];
    const upstream = recordingFetch([sseResponse(chunks)]);
    vi.stubGlobal('fetch', upstream);

    const response = await chatRoute.POST(
      clientRequest('/api/v1/chat/completions', key.key, {
        model: 'pool-openai-edge',
        stream: true,
        temperature: 0.2,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    expect(response.status).toBe(200);
    const sent = upstream.calls[0];
    expect(sent?.body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'hi' },
    ]);
    // Everything the route does not own is forwarded untouched.
    expect(sent?.body).toMatchObject({ model: 'gpt-4o', stream: true, temperature: 0.2 });

    const text = await response.text();
    expect(text).not.toContain('gpt-4o');
    expect(text.match(/"model":"pool-openai-edge"/g)).toHaveLength(2);
    expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('keeps a request that names no route byte-identical, log columns included', async () => {
    anthropicProvider('plain-a');
    const key = createApiKey('plain-key', 'key-plain');
    const chunks = ['data: {"model":"claude-3-haiku","type":"ping"}\r\n', 'data: [DONE]\n\n'];
    const upstream = recordingFetch([sseResponse(chunks)]);
    vi.stubGlobal('fetch', upstream);

    const response = await messagesRoute.POST(
      clientRequest('/api/v1/messages', key.key, {
        model: 'claude-3-haiku',
        stream: true,
        max_tokens: 4,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    // No route: the upstream bytes are the client's bytes, and the body is not reshaped.
    expect(await response.text()).toBe(chunks.join(''));
    expect(upstream.calls[0]?.body).toMatchObject({ model: 'claude-3-haiku' });
    expect(upstream.calls[0]?.body).not.toHaveProperty('system');
    expect(logRows()[0]).toMatchObject({
      route_id: null,
      route_model: null,
      upstream_model: null,
      upstream: 'plain-a',
    });
  });
});

describe('route catalog x tier matrix x both model lists', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('hides a route from a tier, refuses it before the upstream, and serves it to a tier that may', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-gated',
      displayName: 'Gated Pool',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    setTierGrant('pool-gated', 'basic', false);

    const basic = createMemberUser('edge-basic', { tier: 'basic' });
    const basicKey = createApiKeyForActor(
      'edge-basic-key',
      { userId: basic.id, role: 'member' },
      'key-basic',
    );
    // Nothing may reach an upstream while the gate is closed.
    const blocked = recordingFetch([]);
    vi.stubGlobal('fetch', blocked);

    const denied = await messagesRoute.POST(
      clientRequest('/api/v1/messages', basicKey.key, {
        model: 'pool-gated',
        max_tokens: 4,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(denied.status).toBe(403);
    expect(blocked.calls).toHaveLength(0);
    expect(logRows()[0]).toMatchObject({
      status: 403,
      error: 'tier_denied',
      api_key_id: basicKey.public.id,
    });

    // The client list agrees with the gate...
    const listed = await modelsRoute.GET(
      jsonRequest(`${BASE}/api/v1/models`, {
        method: 'GET',
        headers: { 'x-api-key': basicKey.key },
      }),
    );
    expect((await readJson<{ data: ClientModelEntry[] }>(listed)).data).toEqual([]);

    // ...and so does the member view the console renders.
    const mine = await meModelsRoute.GET(
      jsonRequest(`${BASE}/api/me/models`, {
        method: 'GET',
        headers: sessionHeadersFor(basic.id),
      }),
    );
    expect((await readJson<{ data: unknown[] }>(mine)).data).toEqual([]);

    // A tier the matrix allows gets the route through the same entry point.
    const premium = createMemberUser('edge-premium', { tier: 'premium' });
    const premiumKey = createApiKeyForActor(
      'edge-premium-key',
      { userId: premium.id, role: 'member' },
      'key-premium',
    );
    const allowed = recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-5-sonnet' })]);
    vi.stubGlobal('fetch', allowed);
    const served = await messagesRoute.POST(
      clientRequest('/api/v1/messages', premiumKey.key, {
        model: 'pool-gated',
        max_tokens: 4,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(served.status).toBe(200);
    expect(allowed.calls[0]?.body.model).toBe('claude-3-5-sonnet');
  });

  it('answers 503 and burns no attempt when the route speaks only the other protocol', async () => {
    const provider = anthropicProvider();
    const route = makeRoute({
      publicModelId: 'pool-anthropic-only',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const key = createApiKey('wrong-protocol', 'key-wrong-protocol');
    const upstream = recordingFetch([]);
    vi.stubGlobal('fetch', upstream);

    const response = await chatRoute.POST(
      clientRequest('/api/v1/chat/completions', key.key, {
        model: 'pool-anthropic-only',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    expect(response.status).toBe(503);
    expect(await response.text()).toContain('no usable openai target');
    expect(upstream.calls).toHaveLength(0);
    // The route is known, so the row still names it - with zero attempts burned.
    expect(logRows()[0]).toMatchObject({
      status: 503,
      route_id: route.id,
      route_model: 'pool-anthropic-only',
      upstream_model: null,
      attempts: 0,
      path: '/v1/chat/completions',
      protocol: 'openai',
    });
  });
});

describe('request_logs x its consumers', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('serves the routing columns to the admin log reader and omits them on a plain row', async () => {
    const provider = anthropicProvider();
    const route = makeRoute({
      publicModelId: 'pool-logs',
      targets: [target(provider, 'claude-3-haiku')],
    });
    await relay({
      protocol: 'anthropic',
      request: new Request(`${BASE}/api/v1/messages`, { method: 'POST' }),
      body: { model: 'pool-logs', messages: [] },
      fetchImpl: recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]),
    });
    const plainBody = { model: 'claude-3-haiku', messages: [] };
    await relay({
      protocol: 'anthropic',
      request: new Request(`${BASE}/api/v1/messages`, { method: 'POST' }),
      body: plainBody,
      fetchImpl: recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-haiku' })]),
    });

    const response = await adminLogsRoute.GET(
      jsonRequest(`${BASE}/api/admin/logs?limit=10`, { method: 'GET', headers: adminHeaders() }),
    );
    expect(response.status).toBe(200);
    const page = await readJson<{ data: AdminLogEntry[]; nextCursor: string | null }>(response);

    // The routed row carries all four columns, keyed the way the console reads them.
    const routed = page.data.find((entry) => entry.routeId === route.id);
    expect(routed).toMatchObject({
      model: 'pool-logs',
      routeId: route.id,
      routeModel: 'pool-logs',
      upstreamModel: 'claude-3-haiku',
      attempts: 1,
    });
    // The plain row has no routing columns; only the admin-only pool credential fields
    // (which key served it) are added to the DTO it had before routing existed.
    const plain = page.data.find((entry) => entry.routeId === undefined && entry.model === 'claude-3-haiku');
    expect(plain).toBeDefined();
    expect(Object.keys(plain ?? {}).sort()).toEqual([
      'apiKeyId',
      'createdAt',
      'credentialAttempts',
      'credentialId',
      'credentialLabel',
      // C-EGRESS: the egress columns are admin-only and always present (null = direct).
      'egressAirportId',
      'egressAttempts',
      'egressNodeId',
      'egressNodeName',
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
      // C-TRACE: the evidence entry point for an admin log row (absent when not captured, so
      // a plain pre-trace row still renders without it - here every relay call is captured).
      'traceId',
      'upstream',
    ]);
  });

  it('groups routed traffic under the public model name in the stats aggregate', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-stats',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    await relay({
      protocol: 'anthropic',
      request: new Request(`${BASE}/api/v1/messages`, { method: 'POST' }),
      body: { model: 'pool-stats', messages: [] },
      fetchImpl: recordingFetch([
        jsonResponse({
          id: 'm',
          model: 'claude-3-5-sonnet',
          usage: { input_tokens: 9, output_tokens: 4 },
        }),
      ]),
    });

    const stats = computeStats('24h');
    expect(stats.totals.requests).toBe(1);
    expect(stats.totals.inputTokens).toBe(9);
    // One request, one row: the dashboard never sees a doubled call or the upstream name.
    expect(stats.byModel).toEqual([
      { model: 'pool-stats', requests: 1, inputTokens: 9, outputTokens: 4 },
    ]);
  });
});
