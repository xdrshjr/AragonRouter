import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as airportsRoute from '@/app/api/admin/airports/route';
import * as airportRoute from '@/app/api/admin/airports/[id]/route';
import * as airportNodesRoute from '@/app/api/admin/airports/[id]/nodes/route';
import * as nodeRoute from '@/app/api/admin/nodes/[nodeId]/route';
import { closeDb } from '@/lib/db';
import type { AirportNodePublic, AirportPublic } from '@/lib/types';
import {
  adminHeaders,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  type JsonRequestInit,
} from '../test-helpers';

const BASE = 'http://localhost';
/** A subscription URL with a real-looking credential in the query string. */
const SUBSCRIPTION_URL = 'https://sub.example.invalid/api/v1/client?token=super-secret-token';
const OTHER_SUBSCRIPTION_URL = 'https://other.example.invalid/sub?token=other-secret';
const SUBSCRIPTION_TOKEN = 'super-secret-token';

interface DataBody<T> {
  data: T;
}

interface ErrorBody {
  error: { message: string };
}

interface ListBody<T> {
  data: T[];
  nextCursor: string | null;
}

/** A JSON request carrying a real admin session cookie. */
function admin(path: string, init: JsonRequestInit = {}): Request {
  const headers = { ...adminHeaders(), ...init.headers };
  return jsonRequest(`${BASE}${path}`, { ...init, headers });
}

function airportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: 'Alpha', subscriptionUrl: SUBSCRIPTION_URL, ...overrides };
}

function nodeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'HK-1',
    protocol: 'socks5',
    server: 'hk1.example.invalid',
    port: 1080,
    credential: 'hk1-user:hk1-pass',
    ...overrides,
  };
}

async function createAirport(overrides: Record<string, unknown> = {}): Promise<AirportPublic> {
  const response = await airportsRoute.POST(
    admin('/api/admin/airports', { body: airportBody(overrides) }),
  );
  expect(response.status).toBe(201);
  const body = await readJson<DataBody<{ airport: AirportPublic }>>(response);
  return body.data.airport;
}

async function createNode(airportId: string, overrides = {}): Promise<AirportNodePublic> {
  const response = await airportNodesRoute.POST(
    admin(`/api/admin/airports/${airportId}/nodes`, { body: nodeBody(overrides) }),
    routeContext({ id: airportId }),
  );
  expect(response.status).toBe(201);
  return (await readJson<DataBody<AirportNodePublic>>(response)).data;
}

describe('airport CRUD over HTTP', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('creates an airport behind the C4 envelope without echoing the URL', async () => {
    const response = await airportsRoute.POST(
      admin('/api/admin/airports', { body: airportBody() }),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(Object.keys(await readJson(response))).toEqual(['data']);

    const created = await airportsRoute.GET(
      admin('/api/admin/airports?search=Alpha', { method: 'GET' }),
    );
    const text = await created.text();
    expect(text, 'the plaintext token must never reach a response').not.toContain(
      SUBSCRIPTION_TOKEN,
    );
    const page = JSON.parse(text) as ListBody<AirportPublic>;
    const airport = page.data[0] as AirportPublic;
    expect(airport.name).toBe('Alpha');
    expect(airport.enabled).toBe(true);
    expect(airport.autoSync).toBe(true);
    expect(airport.nodeCount).toBe(0);
    expect(airport.summary).toMatchObject({ nodes: 0, healthy: 0 });
    expect(airport.subscriptionUrlHint).toMatch(/redacted/i);
    expect(airport.subscriptionUrlHint).not.toContain(SUBSCRIPTION_TOKEN);
  });

  it('rejects a duplicate name case-insensitively with a 400', async () => {
    await createAirport({ name: 'Alpha' });
    const duplicate = await airportsRoute.POST(
      admin('/api/admin/airports', { body: airportBody({ name: 'alpha' }) }),
    );
    expect(duplicate.status).toBe(400);
    expect((await readJson<ErrorBody>(duplicate)).error.message).toBe(
      'an airport with that name already exists',
    );
  });

  it('rejects an unusable subscription URL and a malformed body', async () => {
    const badUrl = await airportsRoute.POST(
      admin('/api/admin/airports', { body: airportBody({ subscriptionUrl: 'not a url' }) }),
    );
    expect(badUrl.status).toBe(400);

    const notJson = await airportsRoute.POST(admin('/api/admin/airports', { body: '{oops' }));
    expect(notJson.status).toBe(400);
    expect((await readJson<ErrorBody>(notJson)).error.message).toMatch(/valid JSON/);

    const missingUrl = await airportsRoute.POST(
      admin('/api/admin/airports', { body: { name: 'No-Url' } }),
    );
    expect(missingUrl.status).toBe(400);
    expect((await readJson<ErrorBody>(missingUrl)).error.message).toBe(
      'subscriptionUrl is required',
    );
  });

  it('pages the collection with a keyset cursor and filters by enabled', async () => {
    const alpha = await createAirport({ name: 'Alpha' });
    await createAirport({ name: 'Beta' });
    await createAirport({ name: 'Gamma', enabled: false });

    const first = await airportsRoute.GET(admin('/api/admin/airports?limit=2', { method: 'GET' }));
    const firstPage = await readJson<ListBody<AirportPublic>>(first);
    expect(firstPage.data).toHaveLength(2);
    expect(firstPage.nextCursor).toEqual(expect.any(String));

    const cursor = encodeURIComponent(firstPage.nextCursor ?? '');
    const second = await airportsRoute.GET(
      admin(`/api/admin/airports?limit=2&cursor=${cursor}`, { method: 'GET' }),
    );
    const secondPage = await readJson<ListBody<AirportPublic>>(second);
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.nextCursor).toBeNull();

    const disabled = await airportsRoute.GET(
      admin('/api/admin/airports?enabled=false', { method: 'GET' }),
    );
    const disabledPage = await readJson<ListBody<AirportPublic>>(disabled);
    expect(disabledPage.data.map((airport) => airport.name)).toEqual(['Gamma']);

    const enabled = await airportsRoute.GET(
      admin('/api/admin/airports?enabled=true', { method: 'GET' }),
    );
    expect((await readJson<ListBody<AirportPublic>>(enabled)).data).toHaveLength(2);
    expect(alpha.enabled).toBe(true);

    const unreadable = await airportsRoute.GET(
      admin('/api/admin/airports?enabled=maybe', { method: 'GET' }),
    );
    expect(unreadable.status).toBe(400);
    expect((await readJson<ErrorBody>(unreadable)).error.message).toBe(
      'enabled must be true or false',
    );
  });

  it('reads and patches one airport, keeping the stored URL when it is omitted', async () => {
    const created = await createAirport();

    const read = await airportRoute.GET(
      admin(`/api/admin/airports/${created.id}`, { method: 'GET' }),
      routeContext({ id: created.id }),
    );
    expect(read.status).toBe(200);
    expect((await readJson<DataBody<AirportPublic>>(read)).data.subscriptionUrlHint).toBe(
      created.subscriptionUrlHint,
    );

    const renamed = await airportRoute.PATCH(
      admin(`/api/admin/airports/${created.id}`, { method: 'PATCH', body: { name: 'Renamed' } }),
      routeContext({ id: created.id }),
    );
    expect(renamed.status).toBe(200);
    const afterRename = (await readJson<DataBody<AirportPublic>>(renamed)).data;
    expect(afterRename.name).toBe('Renamed');
    // The ciphertext is untouched: re-sealing an unchanged secret would churn the hint.
    expect(afterRename.subscriptionUrlHint).toBe(created.subscriptionUrlHint);

    const moved = await airportRoute.PATCH(
      admin(`/api/admin/airports/${created.id}`, {
        method: 'PATCH',
        body: { subscriptionUrl: OTHER_SUBSCRIPTION_URL, enabled: false },
      }),
      routeContext({ id: created.id }),
    );
    const afterMove = (await readJson<DataBody<AirportPublic>>(moved)).data;
    expect(afterMove.subscriptionUrlHint).toContain('other.example.invalid');
    expect(afterMove.subscriptionUrlHint).toMatch(/redacted/i);
    expect(afterMove.enabled).toBe(false);

    const unknown = await airportRoute.GET(
      admin('/api/admin/airports/missing', { method: 'GET' }),
      routeContext({ id: 'missing' }),
    );
    expect(unknown.status).toBe(404);
    expect((await readJson<ErrorBody>(unknown)).error.message).toBe('airport not found');

    const unknownPatch = await airportRoute.PATCH(
      admin('/api/admin/airports/missing', { method: 'PATCH', body: { name: 'Nope' } }),
      routeContext({ id: 'missing' }),
    );
    expect(unknownPatch.status).toBe(404);
  });

  it('answers 204 on delete, cascades the nodes, and 404 for an unknown id', async () => {
    const created = await createAirport();
    const node = await createNode(created.id);

    const removed = await airportRoute.DELETE(
      admin(`/api/admin/airports/${created.id}`, { method: 'DELETE' }),
      routeContext({ id: created.id }),
    );
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe('');
    expect(removed.headers.get('cache-control')).toBe('no-store');

    for (const response of [
      await airportRoute.GET(
        admin(`/api/admin/airports/${created.id}`, { method: 'GET' }),
        routeContext({ id: created.id }),
      ),
      await nodeRoute.GET(
        admin(`/api/admin/nodes/${node.id}`, { method: 'GET' }),
        routeContext({ nodeId: node.id }),
      ),
    ]) {
      expect(response.status).toBe(404);
    }

    const again = await airportRoute.DELETE(
      admin(`/api/admin/airports/${created.id}`, { method: 'DELETE' }),
      routeContext({ id: created.id }),
    );
    expect(again.status).toBe(404);
  });
});

describe('airport node CRUD over HTTP', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('creates a manual node with a masked credential only', async () => {
    const airport = await createAirport();
    const node = await createNode(airport.id);

    expect(node.airportId).toBe(airport.id);
    expect(node.airportName).toBe('Alpha');
    expect(node.source).toBe('manual');
    expect(node.protocol).toBe('socks5');
    expect(node.engine).toBe('builtin');
    expect(node.credentialHint).toEqual(expect.any(String));
    expect(node.credentialHint).not.toContain('hk1-pass');
    expect(Object.keys(node)).not.toContain('credential');
    expect(JSON.stringify(node)).not.toContain('hk1-pass');

    const list = await airportNodesRoute.GET(
      admin(`/api/admin/airports/${airport.id}/nodes`, { method: 'GET' }),
      routeContext({ id: airport.id }),
    );
    const page = await readJson<ListBody<AirportNodePublic>>(list);
    expect(page.data.map((entry) => entry.id)).toEqual([node.id]);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects an invalid node payload and a duplicate endpoint', async () => {
    const airport = await createAirport();
    await createNode(airport.id);

    for (const [label, body, pattern] of [
      ['no port', { ...nodeBody(), port: undefined }, /port/],
      ['unknown protocol', { ...nodeBody({ name: 'X' }), protocol: 'wireguard' }, /protocol/],
      ['whitespace server', { ...nodeBody({ name: 'Y' }), server: 'hk 1' }, /whitespace/],
    ] as const) {
      const response = await airportNodesRoute.POST(
        admin(`/api/admin/airports/${airport.id}/nodes`, { body }),
        routeContext({ id: airport.id }),
      );
      expect(response.status, label).toBe(400);
      expect((await readJson<ErrorBody>(response)).error.message, label).toMatch(pattern);
    }

    const duplicate = await airportNodesRoute.POST(
      admin(`/api/admin/airports/${airport.id}/nodes`, { body: nodeBody() }),
      routeContext({ id: airport.id }),
    );
    expect(duplicate.status).toBe(400);
    expect((await readJson<ErrorBody>(duplicate)).error.message).toMatch(/already exists/);
  });

  it('scopes nodes to their airport and filters them', async () => {
    const first = await createAirport({ name: 'First' });
    const second = await createAirport({ name: 'Second', subscriptionUrl: OTHER_SUBSCRIPTION_URL });
    const hk = await createNode(first.id);
    await createNode(first.id, {
      name: 'VLESS-1',
      protocol: 'vless',
      server: 'v1.example.invalid',
      port: 443,
      credential: '11111111-2222-3333-4444-555555555555',
    });
    await createNode(second.id, { name: 'JP-1', server: 'jp1.example.invalid' });

    const byProtocol = await airportNodesRoute.GET(
      admin(`/api/admin/airports/${first.id}/nodes?protocol=socks5`, { method: 'GET' }),
      routeContext({ id: first.id }),
    );
    expect(
      (await readJson<ListBody<AirportNodePublic>>(byProtocol)).data.map((entry) => entry.id),
    ).toEqual([hk.id]);

    const bySearch = await airportNodesRoute.GET(
      admin(`/api/admin/airports/${first.id}/nodes?search=VLESS`, { method: 'GET' }),
      routeContext({ id: first.id }),
    );
    expect(
      (await readJson<ListBody<AirportNodePublic>>(bySearch)).data.map((entry) => entry.name),
    ).toEqual(['VLESS-1']);

    const unknownAirport = await airportNodesRoute.GET(
      admin('/api/admin/airports/missing/nodes', { method: 'GET' }),
      routeContext({ id: 'missing' }),
    );
    expect(unknownAirport.status).toBe(404);
  });

  it('patches the four editable node fields and deletes with 204', async () => {
    const airport = await createAirport();
    const node = await createNode(airport.id);

    const patched = await nodeRoute.PATCH(
      admin(`/api/admin/nodes/${node.id}`, {
        method: 'PATCH',
        body: { name: 'HK-renamed', enabled: false, note: 'flaky', position: 7 },
      }),
      routeContext({ nodeId: node.id }),
    );
    expect(patched.status).toBe(200);
    const afterPatch = (await readJson<DataBody<AirportNodePublic>>(patched)).data;
    expect(afterPatch.name).toBe('HK-renamed');
    expect(afterPatch.enabled).toBe(false);
    expect(afterPatch.position).toBe(7);

    const notBoolean = await nodeRoute.PATCH(
      admin(`/api/admin/nodes/${node.id}`, { method: 'PATCH', body: { enabled: 'yes' } }),
      routeContext({ nodeId: node.id }),
    );
    expect(notBoolean.status).toBe(400);

    const removed = await nodeRoute.DELETE(
      admin(`/api/admin/nodes/${node.id}`, { method: 'DELETE' }),
      routeContext({ nodeId: node.id }),
    );
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe('');

    const gone = await nodeRoute.GET(
      admin(`/api/admin/nodes/${node.id}`, { method: 'GET' }),
      routeContext({ nodeId: node.id }),
    );
    expect(gone.status).toBe(404);
    expect((await readJson<ErrorBody>(gone)).error.message).toBe('node not found');

    const twice = await nodeRoute.DELETE(
      admin(`/api/admin/nodes/${node.id}`, { method: 'DELETE' }),
      routeContext({ nodeId: node.id }),
    );
    expect(twice.status).toBe(404);
  });
});
