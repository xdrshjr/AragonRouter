/**
 * C-EGRESS acceptance: the airport client against the published admin contract.
 *
 * The console never mocks the gateway handlers here (they belong to the server work
 * package), but it does pin the *wire*: the URL, the verb, the body, the envelope handling
 * and the exact shape a drifted payload fails with. A fetch stub answers, so a change to a
 * path or to a normaliser fails here instead of in a browser.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  buildAirportsQuery,
  buildNodesQuery,
  bulkAirportNodes,
  createAirport,
  createAirportNode,
  deleteAirport,
  deleteAirportNode,
  describeApiFailure,
  getAirport,
  getAirportNode,
  getEgressStatus,
  getProviderEgress,
  isForbidden,
  isUnauthorized,
  listAirportNodeIds,
  listAirportNodes,
  listAirports,
  listSyncRuns,
  previewEgress,
  putProviderEgress,
  restartEgressCore,
  syncAirport,
  testAirport,
  testAirportNode,
  updateAirport,
  updateAirportNode,
} from '@/components/console/api';

interface Call {
  method: string;
  path: string;
  body: string | null;
}

/** Install one fetch stub; `answer` decides the response for each path. */
function stubFetch(answer: (call: Call) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const call: Call = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: raw,
      body: typeof init?.body === 'string' ? init.body : null,
    };
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
  vi.stubGlobal('fetch', fake);
  return calls;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const AIRPORT = {
  id: 'airport-1',
  name: 'HK-Premium',
  enabled: true,
  autoSync: true,
  syncIntervalMin: 360,
  subscriptionUrlHint: 'https://host/sub?token=[redacted]',
  lastSyncAt: '2026-01-02T01:04:05.000Z',
  lastSyncStatus: 'ok',
  lastSyncError: null,
  traffic: { uploadBytes: 1, downloadBytes: 2, totalBytes: 3 },
  expiresAt: null,
  nodeCount: 1,
  summary: { nodes: 1, healthy: 1, degraded: 0, failing: 0, unsupported: 0, cooling: 0 },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const NODE = {
  id: 'node-1',
  airportId: 'airport-1',
  airportName: 'HK-Premium',
  name: 'HK-01',
  groupName: null,
  protocol: 'vless',
  server: '3.0.181.100',
  port: 50284,
  transport: 'tcp',
  security: 'reality',
  sni: null,
  credentialHint: '••••abcd',
  params: null,
  coreName: 'hk-01',
  engine: 'core',
  source: 'subscription',
  enabled: true,
  position: 0,
  health: 'ok',
  consecutiveFailures: 0,
  cooldownUntil: null,
  lastLatencyMs: 182,
  lastCheckedAt: null,
  lastOkAt: null,
  lastError: null,
  missingSince: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const REPORT = {
  runId: 'run-1',
  status: 'ok',
  dryRun: true,
  added: 1,
  updated: 0,
  removed: 0,
  unchanged: 0,
  skipped: 0,
  nodes: [{ fingerprint: 'fp-1', name: 'HK-01', action: 'add' }],
  userinfo: { uploadBytes: 1, downloadBytes: 2, totalBytes: 3, expiresAt: null },
  format: 'base64',
  error: null,
  durationMs: 10,
};

const EGRESS = {
  providerId: 'provider-1',
  mode: 'airport',
  strategy: 'failover',
  airports: [{ id: 'airport-1', name: 'HK-Premium', position: 0, nodeCount: 1, healthy: 1 }],
  pinnedNodeId: null,
  pinnedNodeName: null,
  allowDirectFallback: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const STATUS = {
  engine: 'core',
  core: {
    enabled: true,
    running: true,
    version: 'v1.19.2',
    binPath: '/usr/local/bin/mihomo',
    pid: 42,
    startedAt: '2026-01-01T00:00:00.000Z',
    restarts: 0,
    lastError: null,
    lanes: [{ index: 0, port: 7891, group: 'lane-0', nodeId: 'node-1' }],
  },
  builtin: { protocols: ['socks5', 'http'] },
  probe: { url: 'https://www.gstatic.com/generate_204', timeoutMs: 5000 },
  nodes: { total: 1, supported: 1, unsupported: 0 },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the query builders are pure and empty-filter aware', () => {
  it('builds the airport list query and omits nothing-means-any', () => {
    expect(buildAirportsQuery()).toBe('');
    expect(buildAirportsQuery({ search: '  hk ', enabled: true, limit: 20 })).toBe(
      '?search=hk&enabled=1&limit=20',
    );
    expect(buildAirportsQuery({ enabled: false })).toBe('?enabled=0');
  });

  it('builds the node query with exactly the parameters the endpoint documents', () => {
    expect(buildNodesQuery()).toBe('');
    expect(
      buildNodesQuery({ search: ' hk ', health: 'failing', protocol: 'vless', enabled: true, limit: 200 }),
    ).toBe('?search=hk&health=failing&protocol=vless&enabled=1&limit=200');
    // A cursor is passed through untouched (it is opaque to the console).
    expect(buildNodesQuery({ cursor: '1|2' })).toBe('?cursor=1%7C2');
    expect(buildNodesQuery({ limit: 0 })).toBe('');
  });
});

describe('every endpoint uses the published path, verb and body', () => {
  it('reads airports and their nodes', async () => {
    const calls = stubFetch((call) =>
      call.path.includes('/nodes')
        ? json({ data: [NODE], nextCursor: 'next-1' })
        : json({ data: [AIRPORT] }),
    );

    const airports = await listAirports();
    expect(airports[0]?.name).toBe('HK-Premium');
    expect(airports[0]?.summary.healthy).toBe(1);

    const page = await listAirportNodes('airport-1', { search: 'hk', limit: 50 });
    expect(page.data[0]?.id).toBe('node-1');
    expect(page.nextCursor).toBe('next-1');

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/admin/airports',
      'GET /api/admin/airports/airport-1/nodes?search=hk&limit=50',
    ]);
  });

  it('creates, patches and deletes an airport', async () => {
    const calls = stubFetch((call) => {
      if (call.method === 'POST') return json({ data: { airport: AIRPORT, sync: REPORT } }, 201);
      if (call.method === 'PATCH') return json({ data: AIRPORT });
      return new Response(null, { status: 204 });
    });

    const created = await createAirport({ name: 'HK-Premium', subscriptionUrl: 'https://h/s', syncNow: true });
    expect(created.airport.id).toBe('airport-1');
    expect(created.sync?.dryRun).toBe(true);

    const saved = await updateAirport('airport-1', { autoSync: false });
    expect(saved.id).toBe('airport-1');

    await expect(deleteAirport('airport-1')).resolves.toBeUndefined();
    // A blank URL is omitted by the caller, so the PATCH never clears the stored one.
    expect(calls[1]?.body).toBe('{"autoSync":false}');
    expect(calls.map((call) => call.method)).toEqual(['POST', 'PATCH', 'DELETE']);
  });

  it('previews a sync before it applies it', async () => {
    const calls = stubFetch(() => json({ data: REPORT }));
    const preview = await syncAirport('airport-1', { dryRun: true });
    expect(preview.runId).toBe('run-1');
    const applied = await syncAirport('airport-1', { dryRun: false });
    expect(applied.dryRun).toBe(true); // the stub answers the same body; the request is the point
    expect(calls[0]?.body).toBe('{"dryRun":true}');
    expect(calls[1]?.body).toBe('{"dryRun":false}');
    expect(calls[0]?.path).toBe('/api/admin/airports/airport-1/sync');
  });

  it('reads the run history and the egress preview as queries, not bodies', async () => {
    const calls = stubFetch((call) =>
      call.path.includes('egress-preview')
        ? json({
            data: {
              providerId: 'provider-1',
              mode: 'airport',
              strategy: 'failover',
              ordered: [
                { nodeId: 'node-1', name: 'HK-01', airport: 'HK-Premium', health: 'ok', latencyMs: 182, engine: 'core' },
              ],
              excluded: { core_unavailable: 2 },
              allowDirectFallback: false,
              pinnedNodeId: null,
              pinnedMissing: false,
            },
          })
        : json({ data: [{ id: 'run-1', airportId: 'airport-1', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: null, status: 'running', mode: 'apply', added: 1, updated: 0, removed: 0, unchanged: 0, skipped: 0, error: null, actor: 'admin' }] }),
    );
    const runs = await listSyncRuns('airport-1', 10);
    expect(runs[0]?.status).toBe('running');
    const preview = await previewEgress('airport-1', 'provider-1');
    expect(preview.ordered[0]?.engine).toBe('core');
    expect(preview.excluded.core_unavailable).toBe(2);
    expect(calls[0]?.path).toBe('/api/admin/airports/airport-1/runs?limit=10');
    expect(calls[1]?.path).toBe('/api/admin/airports/airport-1/egress-preview?providerId=provider-1');
    expect(calls[1]?.method).toBe('GET');
  });

  it('tests one node, a whole airport and a selection', async () => {
    const calls = stubFetch((call) => {
      if (call.path.endsWith('/test') && call.path.includes('/nodes/')) {
        return json({ data: { ok: true, latencyMs: 182, health: 'ok', message: 'ok', checkedAt: '2026-01-02T00:00:00.000Z' } });
      }
      if (call.path.endsWith('/test')) {
        return json({
          data: {
            tested: 1, ok: 1, failed: 0, skipped: 0, truncated: false, pending: 0, durationMs: 200,
            results: [{ nodeId: 'node-1', name: 'HK-01', ok: true, latencyMs: 182, health: 'ok', message: 'ok', checkedAt: '2026-01-02T00:00:00.000Z' }],
          },
        });
      }
      if (call.path.endsWith('/bulk')) return json({ data: { affected: 2 } });
      return json({ data: { ids: ['node-1', 'node-2'], total: 2, truncated: false } });
    });

    const probe = await testAirportNode('node-1');
    expect(probe.health).toBe('ok');
    const summary = await testAirport('airport-1', { onlyEnabled: true });
    expect(summary.results[0]?.name).toBe('HK-01');
    const bulk = await bulkAirportNodes({ action: 'disable', ids: ['node-1', 'node-2'] });
    expect(bulk.affected).toBe(2);
    const ids = await listAirportNodeIds('airport-1');
    expect(ids.ids).toEqual(['node-1', 'node-2']);

    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/admin/nodes/node-1/test',
      'POST /api/admin/airports/airport-1/test',
      'POST /api/admin/nodes/bulk',
      'GET /api/admin/nodes/ids?airportId=airport-1',
    ]);
    expect(calls[1]?.body).toBe('{"onlyEnabled":true}');
    expect(calls[2]?.body).toBe('{"action":"disable","ids":["node-1","node-2"]}');
  });

  it('creates, patches and deletes nodes', async () => {
    const calls = stubFetch((call) => {
      if (call.method === 'DELETE') return new Response(null, { status: 204 });
      if (call.method === 'POST') return json({ data: NODE }, 201);
      if (call.path.startsWith('/api/admin/nodes/')) return json({ data: NODE });
      return json({ data: NODE });
    });
    await createAirportNode('airport-1', { name: 'HK-01', protocol: 'vless', server: 'h', port: 443 });
    await updateAirportNode('node-1', { enabled: false });
    await getAirportNode('node-1');
    await expect(deleteAirportNode('node-1')).resolves.toBeUndefined();
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/admin/airports/airport-1/nodes',
      'PATCH /api/admin/nodes/node-1',
      'GET /api/admin/nodes/node-1',
      'DELETE /api/admin/nodes/node-1',
    ]);
    expect(calls[1]?.body).toBe('{"enabled":false}');
  });

  it('reads and writes the engine status and a provider binding', async () => {
    const calls = stubFetch((call) => {
      if (call.path.startsWith('/api/admin/egress/')) return json({ data: STATUS });
      return json({ data: EGRESS });
    });
    const status = await getEgressStatus();
    expect(status.core.lanes[0]?.port).toBe(7891);
    const restarted = await restartEgressCore('console');
    expect(restarted.engine).toBe('core');
    const binding = await getProviderEgress('provider-1');
    expect(binding.airports[0]?.healthy).toBe(1);
    const saved = await putProviderEgress('provider-1', {
      mode: 'airport',
      strategy: 'round-robin',
      airportIds: ['airport-1'],
      allowDirectFallback: true,
    });
    expect(saved.mode).toBe('airport');
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /api/admin/egress/status',
      'POST /api/admin/egress/restart',
      'GET /api/admin/providers/provider-1/egress',
      'PUT /api/admin/providers/provider-1/egress',
    ]);
    expect(calls[1]?.body).toBe('{"reason":"console"}');
    expect(calls[3]?.body).toBe(
      '{"mode":"airport","strategy":"round-robin","airportIds":["airport-1"],"allowDirectFallback":true}',
    );
  });

  it('encodes an id that carries a slash or a space', async () => {
    const calls = stubFetch(() => json({ data: AIRPORT }));
    await getAirport('a/b c');
    expect(calls[0]?.path).toBe('/api/admin/airports/a%2Fb%20c');
  });
});

describe('a payload that cannot be rendered is a protocol fault', () => {
  it('refuses an airport without an id or with a broken envelope', async () => {
    stubFetch(() => json({ data: [{ name: 'no id' }] }));
    await expect(listAirports()).rejects.toMatchObject({ kind: 'protocol' });

    stubFetch(() => json({ notData: true }));
    await expect(listAirports()).rejects.toMatchObject({ kind: 'protocol' });

    stubFetch(() => json({ data: { id: '', name: 'blank id' } }));
    await expect(getAirport('x')).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('refuses a node whose protocol or health nobody can label', async () => {
    stubFetch(() => json({ data: [{ ...NODE, protocol: 'wireguard' }] }));
    await expect(listAirportNodes('airport-1')).rejects.toBeInstanceOf(ApiError);

    stubFetch(() => json({ data: [{ ...NODE, health: 'great' }] }));
    await expect(listAirportNodes('airport-1')).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('refuses a sync report without a status and an engine nobody can name', async () => {
    stubFetch(() => json({ data: { ...REPORT, status: 'weird' } }));
    await expect(syncAirport('airport-1')).rejects.toMatchObject({ kind: 'protocol' });

    stubFetch(() => json({ data: { ...STATUS, engine: 'magic' } }));
    await expect(getEgressStatus()).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('keeps a drifted counter instead of failing the whole row', async () => {
    stubFetch(() =>
      json({ data: [{ ...AIRPORT, summary: null, nodeCount: 'many', expiresAt: 7 }] }),
    );
    const [row] = await listAirports();
    expect(row?.summary.nodes).toBe(0);
    expect(row?.nodeCount).toBe(0);
    expect(row?.expiresAt).toBeNull();
  });
});

describe('guard semantics come from the shared transport', () => {
  it('turns a 401 into the session-expiry failure', async () => {
    stubFetch(() => json({ error: { message: 'unauthorized' } }, 401));
    const failure = await listAirports().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(isUnauthorized(failure)).toBe(true);
    expect((failure as ApiError).message).toContain('session has expired');
  });

  it('keeps a 403 as `forbidden` for the panel to translate', async () => {
    stubFetch(() => json({ error: { message: 'forbidden' } }, 403));
    const failure = await listAirports().catch((error: unknown) => error);
    expect(isForbidden(failure)).toBe(true);
    expect(describeApiFailure(failure)).toContain('Administrator access required');
  });

  it('surfaces a 409 with the server sentence, so a busy sync explains itself', async () => {
    stubFetch(() => json({ error: { message: 'a sync for this airport is already running' } }, 409));
    await expect(syncAirport('airport-1')).rejects.toThrow(/already running/);
  });
});
