import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as airportsRoute from '@/app/api/admin/airports/route';
import * as airportRoute from '@/app/api/admin/airports/[id]/route';
import * as airportSyncRoute from '@/app/api/admin/airports/[id]/sync/route';
import * as airportNodesRoute from '@/app/api/admin/airports/[id]/nodes/route';
import * as airportTestRoute from '@/app/api/admin/airports/[id]/test/route';
import * as airportRunsRoute from '@/app/api/admin/airports/[id]/runs/route';
import * as previewRoute from '@/app/api/admin/airports/[id]/egress-preview/route';
import * as nodeRoute from '@/app/api/admin/nodes/[nodeId]/route';
import * as nodeTestRoute from '@/app/api/admin/nodes/[nodeId]/test/route';
import * as nodeBulkRoute from '@/app/api/admin/nodes/bulk/route';
import * as nodeIdsRoute from '@/app/api/admin/nodes/ids/route';
import * as egressStatusRoute from '@/app/api/admin/egress/status/route';
import * as egressRestartRoute from '@/app/api/admin/egress/restart/route';
import * as providerEgressRoute from '@/app/api/admin/providers/[id]/egress/route';
import { closeDb } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import { createProvider } from '@/lib/providers';
import type { AirportNodePublic, AirportPublic, ProviderPublic } from '@/lib/types';
import {
  UPSTREAM_ANTHROPIC_KEY,
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
  type JsonRequestInit,
} from '../test-helpers';

/**
 * C-EGRESS guard matrix.
 *
 * Every method of the surface is exercised three times - as a guest, as a `member` and as an
 * `admin` - because `withAdmin` is the only thing between a signed-in member and the egress
 * topology (node addresses, subscription hints, engine control). The refusal cases also assert
 * the *absence* of every node and airport field: a guard that answers before the handler runs
 * must not be the only reason nothing leaked.
 *
 * The nodes are `vless`, i.e. dialable only by the optional core, so the probe endpoints return
 * immediately ("the egress core is not running") instead of opening a socket.
 */

const BASE = 'http://localhost';
const SUBSCRIPTION_URL = 'https://sub.example.invalid/link?token=super-secret-token';

/** The fetch boundary of a sync (see `sync-route.test.ts`); everything else stays real. */
const transport = vi.hoisted(() => ({
  respond: null as null | (() => Promise<unknown>),
}));

vi.mock('@/lib/egress/subscribe/fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/egress/subscribe/fetch')>();
  return {
    ...actual,
    fetchSubscription: async () => {
      if (!transport.respond) throw new Error('no transport stub configured');
      return transport.respond();
    },
  };
});

interface GuardCase {
  name: string;
  run: (headers: Record<string, string>) => Promise<Response>;
  /** Status an admitted admin gets, so "the guard passed" is proven per method. */
  adminStatus: number;
}

interface Arrange {
  airport: AirportPublic;
  node: AirportNodePublic;
  provider: ProviderPublic;
}

/** A request for `path`, with the caller's session cookie merged in. */
function request(path: string, init: JsonRequestInit, headers: Record<string, string>): Request {
  return jsonRequest(`${BASE}${path}`, { ...init, headers: { ...headers, ...init.headers } });
}

let counter = 0;

/** Unique names/servers per invocation: several cases create rows on the same fixture. */
function unique(): number {
  counter += 1;
  return counter;
}

function disposableAirport(): AirportPublic {
  return createAirport({ name: `Guard-${unique()}`, subscriptionUrl: SUBSCRIPTION_URL });
}

function disposableNode(airportId: string): AirportNodePublic {
  const suffix = unique();
  return createNode({
    airportId,
    raw: {
      name: `GUARD-HK-${suffix}`,
      protocol: 'vless',
      server: `guard-node-${suffix}.example.invalid`,
      port: 443,
      credential: '11111111-2222-3333-4444-555555555555',
    },
  });
}

function buildCases({ airport, node, provider }: Arrange): GuardCase[] {
  const airportCtx = routeContext({ id: airport.id });
  const nodeCtx = routeContext({ nodeId: node.id });
  return [
    {
      name: 'GET /api/admin/airports',
      run: (headers) =>
        airportsRoute.GET(request('/api/admin/airports', { method: 'GET' }, headers)),
      adminStatus: 200,
    },
    {
      name: 'POST /api/admin/airports',
      run: (headers) =>
        airportsRoute.POST(
          request(
            '/api/admin/airports',
            { body: { name: `Created-${unique()}`, subscriptionUrl: SUBSCRIPTION_URL } },
            headers,
          ),
        ),
      adminStatus: 201,
    },
    {
      name: 'GET /api/admin/airports/[id]',
      run: (headers) =>
        airportRoute.GET(
          request(`/api/admin/airports/${airport.id}`, { method: 'GET' }, headers),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'PATCH /api/admin/airports/[id]',
      run: (headers) =>
        airportRoute.PATCH(
          request(`/api/admin/airports/${airport.id}`, { method: 'PATCH', body: {} }, headers),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'DELETE /api/admin/airports/[id]',
      run: (headers) => {
        const disposable = disposableAirport();
        return airportRoute.DELETE(
          request(`/api/admin/airports/${disposable.id}`, { method: 'DELETE' }, headers),
          routeContext({ id: disposable.id }),
        );
      },
      adminStatus: 204,
    },
    {
      name: 'POST /api/admin/airports/[id]/sync',
      run: (headers) =>
        airportSyncRoute.POST(
          request(`/api/admin/airports/${airport.id}/sync`, { body: { dryRun: true } }, headers),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/airports/[id]/nodes',
      run: (headers) =>
        airportNodesRoute.GET(
          request(`/api/admin/airports/${airport.id}/nodes`, { method: 'GET' }, headers),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'POST /api/admin/airports/[id]/nodes',
      run: (headers) =>
        airportNodesRoute.POST(
          request(
            `/api/admin/airports/${airport.id}/nodes`,
            {
              body: {
                name: `GUARD-MANUAL-${unique()}`,
                protocol: 'vless',
                server: `manual-${unique()}.example.invalid`,
                port: 443,
                credential: '11111111-2222-3333-4444-555555555555',
              },
            },
            headers,
          ),
          airportCtx,
        ),
      adminStatus: 201,
    },
    {
      name: 'POST /api/admin/airports/[id]/test',
      run: (headers) =>
        airportTestRoute.POST(
          request(
            `/api/admin/airports/${airport.id}/test`,
            { body: { onlyUnhealthy: true } },
            headers,
          ),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/airports/[id]/runs',
      run: (headers) =>
        airportRunsRoute.GET(
          request(`/api/admin/airports/${airport.id}/runs?limit=5`, { method: 'GET' }, headers),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/airports/[id]/egress-preview',
      run: (headers) =>
        previewRoute.GET(
          request(
            `/api/admin/airports/${airport.id}/egress-preview?providerId=${provider.id}`,
            { method: 'GET' },
            headers,
          ),
          airportCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/nodes/[nodeId]',
      run: (headers) =>
        nodeRoute.GET(request(`/api/admin/nodes/${node.id}`, { method: 'GET' }, headers), nodeCtx),
      adminStatus: 200,
    },
    {
      name: 'PATCH /api/admin/nodes/[nodeId]',
      run: (headers) =>
        nodeRoute.PATCH(
          request(`/api/admin/nodes/${node.id}`, { method: 'PATCH', body: {} }, headers),
          nodeCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'DELETE /api/admin/nodes/[nodeId]',
      run: (headers) => {
        // A throwaway airport as well, so "the refused calls left arrange.airport alone" holds.
        const host = disposableAirport();
        const disposable = disposableNode(host.id);
        return nodeRoute.DELETE(
          request(`/api/admin/nodes/${disposable.id}`, { method: 'DELETE' }, headers),
          routeContext({ nodeId: disposable.id }),
        );
      },
      adminStatus: 204,
    },
    {
      name: 'POST /api/admin/nodes/[nodeId]/test',
      run: (headers) =>
        nodeTestRoute.POST(
          request(`/api/admin/nodes/${node.id}/test`, { body: {} }, headers),
          nodeCtx,
        ),
      adminStatus: 200,
    },
    {
      name: 'POST /api/admin/nodes/bulk',
      run: (headers) =>
        nodeBulkRoute.POST(
          request('/api/admin/nodes/bulk', { body: { action: 'enable', ids: [node.id] } }, headers),
        ),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/nodes/ids',
      run: (headers) =>
        nodeIdsRoute.GET(request('/api/admin/nodes/ids?limit=5', { method: 'GET' }, headers)),
      adminStatus: 200,
    },
    {
      name: 'GET /api/admin/egress/status',
      run: (headers) =>
        egressStatusRoute.GET(request('/api/admin/egress/status', { method: 'GET' }, headers)),
      adminStatus: 200,
    },
    {
      name: 'POST /api/admin/egress/restart',
      run: (headers) =>
        egressRestartRoute.POST(request('/api/admin/egress/restart', { body: {} }, headers)),
      // The core is not configured in the unit environment; that is a 409, not a guard failure.
      adminStatus: 409,
    },
    {
      name: 'GET /api/admin/providers/[id]/egress',
      run: (headers) =>
        providerEgressRoute.GET(
          request(`/api/admin/providers/${provider.id}/egress`, { method: 'GET' }, headers),
          routeContext({ id: provider.id }),
        ),
      adminStatus: 200,
    },
    {
      name: 'PUT /api/admin/providers/[id]/egress',
      run: (headers) =>
        providerEgressRoute.PUT(
          request(
            `/api/admin/providers/${provider.id}/egress`,
            { method: 'PUT', body: { mode: 'direct' } },
            headers,
          ),
          routeContext({ id: provider.id }),
        ),
      adminStatus: 200,
    },
  ];
}

describe('airport egress API guards', () => {
  let arrange: Arrange;

  beforeEach(() => {
    prepareTestEnv();
    transport.respond = async () => ({
      body: 'socks5://hk1-user:hk1-pass@hk1.example.invalid:1080#HK-1',
      contentType: 'text/plain',
      userinfo: null,
      bytes: 60,
      redirectLocation: null,
    });
    const airport = createAirport({ name: 'Guard-Airport', subscriptionUrl: SUBSCRIPTION_URL });
    const node = createNode({
      airportId: airport.id,
      raw: {
        name: 'GUARD-HK-1',
        protocol: 'vless',
        server: 'guard-node.example.invalid',
        port: 443,
        credential: '11111111-2222-3333-4444-555555555555',
      },
    });
    const provider = createProvider({
      name: 'guard-provider',
      protocol: 'anthropic',
      baseUrl: 'https://anthropic-base-canary.invalid/v1',
      apiKey: UPSTREAM_ANTHROPIC_KEY,
    });
    arrange = { airport, node, provider };
  });

  afterEach(() => {
    transport.respond = null;
    closeDb();
  });

  it('answers 401 with the C3 envelope for every endpoint when nobody is signed in', async () => {
    for (const testCase of buildCases(arrange)) {
      const response = await testCase.run({});
      expect(response.status, `guest ${testCase.name}`).toBe(401);
      expect(await readJson(response), `guest ${testCase.name}`).toEqual({
        error: { message: 'unauthorized' },
      });
    }
  });

  it('answers 403 for a member on every endpoint and leaves the topology untouched', async () => {
    const headers = memberHeaders(createMemberUser('guard-member'));
    for (const testCase of buildCases(arrange)) {
      const response = await testCase.run(headers);
      expect(response.status, `member ${testCase.name}`).toBe(403);
      expect(await readJson(response), `member ${testCase.name}`).toEqual({
        error: { message: 'forbidden' },
      });
    }
    // The refused calls changed nothing: no bulk enable, no sync, no restart.
    const read = await airportRoute.GET(
      request(`/api/admin/airports/${arrange.airport.id}`, { method: 'GET' }, adminHeaders()),
      routeContext({ id: arrange.airport.id }),
    );
    const airport = (await readJson<{ data: AirportPublic }>(read)).data;
    expect(airport.lastSyncStatus).toBeNull();
    expect(airport.nodeCount).toBe(1);

    // The binding is still the default `direct` one: the refused PUT changed nothing either.
    const binding = await providerEgressRoute.GET(
      request(
        `/api/admin/providers/${arrange.provider.id}/egress`,
        { method: 'GET' },
        adminHeaders(),
      ),
      routeContext({ id: arrange.provider.id }),
    );
    expect((await readJson<{ data: { mode: string } }>(binding)).data.mode).toBe('direct');
  });

  it('never leaks a node or airport field in a refusal body', async () => {
    const member = memberHeaders(createMemberUser('guard-leak-member'));
    const forbidden = [
      arrange.airport.id,
      arrange.airport.name,
      arrange.node.id,
      arrange.node.name,
      arrange.node.server,
      'subscriptionUrlHint',
      'credentialHint',
      'coreName',
      'health',
    ];
    for (const headers of [{}, member]) {
      for (const testCase of buildCases(arrange)) {
        const text = await (await testCase.run(headers)).text();
        expect(Object.keys(JSON.parse(text)), testCase.name).toEqual(['error']);
        for (const field of forbidden) {
          expect(text, `${testCase.name} leaked ${field}`).not.toContain(field);
        }
        expect(text, testCase.name).not.toContain('super-secret-token');
      }
    }
  });

  it('admits an admin on every endpoint', async () => {
    const headers = adminHeaders();
    for (const testCase of buildCases(arrange)) {
      const response = await testCase.run(headers);
      expect(response.status, `admin ${testCase.name}`).toBe(testCase.adminStatus);
      expect([401, 403], `admin ${testCase.name}`).not.toContain(response.status);
    }
  });

  it('answers 401 for an expired session instead of serving the topology', async () => {
    const headers = adminHeaders();
    const { execute } = await import('@/lib/db');
    execute('UPDATE user_sessions SET expires_at = 1');
    const response = await nodeRoute.GET(
      request(`/api/admin/nodes/${arrange.node.id}`, { method: 'GET' }, headers),
      routeContext({ nodeId: arrange.node.id }),
    );
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain(arrange.node.server);
  });
});
