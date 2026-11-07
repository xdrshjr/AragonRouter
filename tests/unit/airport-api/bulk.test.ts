import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as airportsRoute from '@/app/api/admin/airports/route';
import * as airportRoute from '@/app/api/admin/airports/[id]/route';
import * as airportNodesRoute from '@/app/api/admin/airports/[id]/nodes/route';
import * as nodeBulkRoute from '@/app/api/admin/nodes/bulk/route';
import * as nodeIdsRoute from '@/app/api/admin/nodes/ids/route';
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
const SUBSCRIPTION_URL = 'https://sub.example.invalid/link?token=super-secret-token';
/** The kernel's `BULK_MAX_IDS` (nodes/crud.ts): one past this is a 400. */
const BULK_MAX_IDS = 500;

interface DataBody<T> {
  data: T;
}

interface ErrorBody {
  error: { message: string };
}

interface IdScope {
  ids: string[];
  total: number;
  truncated: boolean;
}

function admin(path: string, init: JsonRequestInit = {}): Request {
  const headers = { ...adminHeaders(), ...init.headers };
  return jsonRequest(`${BASE}${path}`, { ...init, headers });
}

async function createAirport(name = 'Alpha'): Promise<AirportPublic> {
  const response = await airportsRoute.POST(
    admin('/api/admin/airports', { body: { name, subscriptionUrl: SUBSCRIPTION_URL } }),
  );
  expect(response.status).toBe(201);
  return (await readJson<DataBody<{ airport: AirportPublic }>>(response)).data.airport;
}

async function createNode(airportId: string, overrides: Record<string, unknown> = {}) {
  const response = await airportNodesRoute.POST(
    admin(`/api/admin/airports/${airportId}/nodes`, {
      body: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk1.example.invalid',
        port: 1080,
        credential: 'hk1-user:hk1-pass',
        ...overrides,
      },
    }),
    routeContext({ id: airportId }),
  );
  expect(response.status).toBe(201);
  return (await readJson<DataBody<AirportNodePublic>>(response)).data;
}

function bulk(body: unknown): Promise<Response> {
  return nodeBulkRoute.POST(admin('/api/admin/nodes/bulk', { body }));
}

async function affectedOf(response: Response): Promise<number> {
  return (await readJson<DataBody<{ affected: number }>>(response)).data.affected;
}

async function listNodes(airportId: string, query = ''): Promise<AirportNodePublic[]> {
  const response = await airportNodesRoute.GET(
    admin(`/api/admin/airports/${airportId}/nodes${query}`, { method: 'GET' }),
    routeContext({ id: airportId }),
  );
  return (await readJson<DataBody<AirportNodePublic[]>>(response)).data;
}

describe('airport node bulk actions', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('enables and disables a batch and reports the affected count', async () => {
    const airport = await createAirport();
    const first = await createNode(airport.id);
    const second = await createNode(airport.id, { name: 'JP-1', server: 'jp1.example.invalid' });
    const ids = [first.id, second.id];

    const disabled = await bulk({ action: 'disable', ids });
    expect(disabled.status).toBe(200);
    expect(await affectedOf(disabled)).toBe(2);
    expect((await listNodes(airport.id)).map((node) => node.enabled)).toEqual([false, false]);

    const enabled = await bulk({ action: 'enable', ids });
    expect(enabled.status).toBe(200);
    expect((await listNodes(airport.id)).map((node) => node.enabled)).toEqual([true, true]);
  });

  it('deletes a batch idempotently and recomputes the airport counter', async () => {
    const airport = await createAirport();
    const first = await createNode(airport.id);
    const second = await createNode(airport.id, { name: 'JP-1', server: 'jp1.example.invalid' });
    const ids = [first.id, second.id];

    const removed = await bulk({ action: 'delete', ids });
    expect(removed.status).toBe(200);
    expect(await affectedOf(removed)).toBe(2);
    expect(await listNodes(airport.id)).toEqual([]);

    // Idempotent: the second attempt is not a 404 and does not fail the batch.
    const again = await bulk({ action: 'delete', ids });
    expect(again.status).toBe(200);
    expect(await affectedOf(again)).toBe(2);

    const read = await airportRoute.GET(
      admin(`/api/admin/airports/${airport.id}`, { method: 'GET' }),
      routeContext({ id: airport.id }),
    );
    expect((await readJson<DataBody<AirportPublic>>(read)).data.nodeCount).toBe(0);
  });

  it('accepts exactly the documented maximum of 500 ids and rejects one more', async () => {
    const airport = await createAirport();
    const node = await createNode(airport.id);

    // 500 references to one node: the length check runs before the ids are de-duplicated.
    const atCap = Array.from({ length: BULK_MAX_IDS }, () => node.id);
    const accepted = await bulk({ action: 'enable', ids: atCap });
    expect(accepted.status).toBe(200);
    expect(await affectedOf(accepted)).toBe(1);

    const overCap = Array.from({ length: BULK_MAX_IDS + 1 }, () => node.id);
    const rejected = await bulk({ action: 'enable', ids: overCap });
    expect(rejected.status).toBe(400);
    expect((await readJson<ErrorBody>(rejected)).error.message).toBe(
      `at most ${BULK_MAX_IDS} ids may be changed at once`,
    );
  });

  it('rejects a malformed bulk body with a 400', async () => {
    const airport = await createAirport();
    const node = await createNode(airport.id);

    for (const [label, body, message] of [
      ['empty ids', { action: 'enable', ids: [] }, 'ids must be a non-empty array'],
      ['ids not an array', { action: 'enable', ids: 'all' }, 'ids must be a non-empty array'],
      [
        'unknown action',
        { action: 'restart', ids: [node.id] },
        'action must be enable, disable or delete',
      ],
    ] as const) {
      const response = await bulk(body);
      expect(response.status, label).toBe(400);
      expect((await readJson<ErrorBody>(response)).error.message, label).toBe(message);
    }

    const notJson = await bulk('not json at all');
    expect(notJson.status).toBe(400);
    expect((await readJson<ErrorBody>(notJson)).error.message).toMatch(/valid JSON/);
  });
});

describe('airport node id scope ("select all matching")', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  async function readScope(query = ''): Promise<IdScope> {
    const response = await nodeIdsRoute.GET(
      admin(`/api/admin/nodes/ids${query}`, { method: 'GET' }),
    );
    expect(response.status).toBe(200);
    return (await readJson<DataBody<IdScope>>(response)).data;
  }

  it('returns every id matching the filters the list endpoint uses', async () => {
    const airport = await createAirport();
    const hk = await createNode(airport.id);
    const vless = await createNode(airport.id, {
      name: 'VLESS-1',
      protocol: 'vless',
      server: 'v1.example.invalid',
      port: 443,
      credential: '11111111-2222-3333-4444-555555555555',
    });
    await createNode(airport.id, { name: 'JP-1', server: 'jp1.example.invalid' });

    const all = await readScope();
    expect(all.total).toBe(3);
    expect(all.ids).toHaveLength(3);
    expect(all.truncated).toBe(false);

    // The selection must equal the page it was made from, filter for filter.
    const queries = ['?protocol=vless', '?search=HK', '?health=unknown', '?onlyUnhealthy=true'];
    for (const query of queries) {
      const scope = await readScope(query);
      const listed = await listNodes(airport.id, query);
      expect(scope.ids, query).toEqual(listed.map((node) => node.id));
    }

    const scoped = await readScope(`?airportId=${airport.id}`);
    expect(scoped.ids).toHaveLength(3);

    const byProtocol = await readScope('?protocol=vless');
    expect(byProtocol.ids).toEqual([vless.id]);
    expect(byProtocol.total).toBe(1);
    expect(hk.id).not.toBe(vless.id);
  });

  it('narrows to the disabled nodes and rejects an unreadable filter', async () => {
    const airport = await createAirport();
    const first = await createNode(airport.id);
    await createNode(airport.id, { name: 'JP-1', server: 'jp1.example.invalid' });
    await bulk({ action: 'disable', ids: [first.id] });

    const disabled = await readScope('?enabled=false');
    expect(disabled.ids).toEqual([first.id]);
    expect(disabled.total).toBe(1);

    const unreadable = await nodeIdsRoute.GET(
      admin('/api/admin/nodes/ids?enabled=nope', { method: 'GET' }),
    );
    expect(unreadable.status).toBe(400);
    expect((await readJson<ErrorBody>(unreadable)).error.message).toBe(
      'enabled must be true or false',
    );
  });
});
