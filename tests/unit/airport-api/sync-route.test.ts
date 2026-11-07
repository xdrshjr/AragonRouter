import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as airportsRoute from '@/app/api/admin/airports/route';
import * as airportRoute from '@/app/api/admin/airports/[id]/route';
import * as syncRoute from '@/app/api/admin/airports/[id]/sync/route';
import * as nodesRoute from '@/app/api/admin/airports/[id]/nodes/route';
import * as runsRoute from '@/app/api/admin/airports/[id]/runs/route';
import { closeDb } from '@/lib/db';
import { SubscriptionFetchError } from '@/lib/egress/subscribe/fetch';
import { isSyncRunning } from '@/lib/egress/subscribe/sync';
import type {
  AirportNodePublic,
  AirportPublic,
  AirportSyncReport,
  AirportSyncRun,
} from '@/lib/types';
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
const SUBSCRIPTION_TOKEN = 'super-secret-token';

/** Two dialable endpoints: enough to prove the diff counts, without a socket. */
const SUBSCRIPTION_BODY = [
  'socks5://hk1-user:hk1-pass@hk1.example.invalid:1080#HK-1',
  'socks5://jp1-user:jp1-pass@jp1.example.invalid:1080#JP-1',
].join('\n');

/** The subset of `SubscriptionFetchResult` this suite needs. */
interface FetchResult {
  body: string;
  contentType: string | null;
  userinfo: null;
  bytes: number;
  redirectLocation: string | null;
}

/**
 * The network boundary of a sync, replaced by a stub.
 *
 * `syncAirport` owns the transaction, the diff and the run row; the only uncontrollable part is
 * the fetch, and `fetchSubscription` is the module-level seam the kernel itself documents. Every
 * other export of that module (`SubscriptionFetchError`, `assertSubscriptionUrl`, the redirect
 * and size guards) stays real, so the CRUD fixtures still validate their URLs production-style.
 */
const transport = vi.hoisted(() => ({
  respond: null as null | (() => Promise<FetchResult>),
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

interface DataBody<T> {
  data: T;
}

interface ErrorBody {
  error: { message: string };
}

function admin(path: string, init: JsonRequestInit = {}): Request {
  const headers = { ...adminHeaders(), ...init.headers };
  return jsonRequest(`${BASE}${path}`, { ...init, headers });
}

function respondWith(body: string): void {
  transport.respond = async () => ({
    body,
    contentType: 'text/plain',
    userinfo: null,
    bytes: body.length,
    redirectLocation: null,
  });
}

async function createAirport(overrides: Record<string, unknown> = {}): Promise<AirportPublic> {
  const response = await airportsRoute.POST(
    admin('/api/admin/airports', {
      body: { name: 'Alpha', subscriptionUrl: SUBSCRIPTION_URL, ...overrides },
    }),
  );
  expect(response.status).toBe(201);
  return (await readJson<DataBody<{ airport: AirportPublic }>>(response)).data.airport;
}

function callSync(id: string, body?: unknown): Promise<Response> {
  return syncRoute.POST(
    admin(`/api/admin/airports/${id}/sync`, { body }),
    routeContext({ id }),
  );
}

async function readNodes(id: string): Promise<AirportNodePublic[]> {
  const response = await nodesRoute.GET(
    admin(`/api/admin/airports/${id}/nodes`, { method: 'GET' }),
    routeContext({ id }),
  );
  return (await readJson<DataBody<AirportNodePublic[]>>(response)).data;
}

async function readRuns(id: string): Promise<AirportSyncRun[]> {
  const response = await runsRoute.GET(
    admin(`/api/admin/airports/${id}/runs`, { method: 'GET' }),
    routeContext({ id }),
  );
  return (await readJson<DataBody<AirportSyncRun[]>>(response)).data;
}

/** Poll until the per-airport sync lock is taken, so the busy case cannot race. */
async function waitForSyncToStart(id: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (isSyncRunning(id)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('the sync never started');
}

describe('airport sync route', () => {
  beforeEach(() => {
    prepareTestEnv();
    transport.respond = null;
  });

  afterEach(() => {
    transport.respond = null;
    closeDb();
  });

  it('answers a dry run with the documented report and writes no node', async () => {
    respondWith(SUBSCRIPTION_BODY);
    const airport = await createAirport();

    const response = await callSync(airport.id, { dryRun: true });
    expect(response.status).toBe(200);
    const report = (await readJson<DataBody<AirportSyncReport>>(response)).data;
    expect(report.dryRun).toBe(true);
    expect(report.status).toBe('ok');
    // C-2/D-6: a preview reports the diff it would apply, not zeros.
    expect(report.added).toBe(2);
    expect(report.updated).toBe(0);
    expect(report.removed).toBe(0);
    expect(report.unchanged).toBe(0);
    expect(report.nodes.map((entry) => entry.action)).toEqual(['add', 'add']);
    expect(report.error).toBeNull();
    expect(report.userinfo).toBeNull();

    expect(await readNodes(airport.id)).toEqual([]);
    // A preview still leaves a run row: an incident must stay reconstructible.
    const runs = await readRuns(airport.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ mode: 'dry-run', status: 'ok', actor: 'admin' });

    // ... and it must not touch the airport's own sync columns.
    const read = await airportRoute.GET(
      admin(`/api/admin/airports/${airport.id}`, { method: 'GET' }),
      routeContext({ id: airport.id }),
    );
    const after = (await readJson<DataBody<AirportPublic>>(read)).data;
    expect(after.lastSyncStatus).toBeNull();
    expect(after.nodeCount).toBe(0);
  });

  it('applies a sync and returns the exact report shape', async () => {
    respondWith(SUBSCRIPTION_BODY);
    const airport = await createAirport();

    const response = await callSync(airport.id, {});
    expect(response.status).toBe(200);
    const report = (await readJson<DataBody<AirportSyncReport>>(response)).data;
    expect(Object.keys(report).sort()).toEqual([
      'added',
      'dryRun',
      'durationMs',
      'error',
      'format',
      'nodes',
      'removed',
      'replaced',
      'runId',
      'skipped',
      'status',
      'unchanged',
      'updated',
      'userinfo',
    ]);
    expect(report).toMatchObject({ status: 'ok', dryRun: false, added: 2, format: 'links' });
    expect(report.durationMs).toBeGreaterThanOrEqual(0);

    const nodes = await readNodes(airport.id);
    expect(nodes.map((node) => node.name).sort()).toEqual(['HK-1', 'JP-1']);

    const read = await airportRoute.GET(
      admin(`/api/admin/airports/${airport.id}`, { method: 'GET' }),
      routeContext({ id: airport.id }),
    );
    const after = (await readJson<DataBody<AirportPublic>>(read)).data;
    expect(after.lastSyncStatus).toBe('ok');
    expect(after.lastSyncError).toBeNull();
    expect(after.lastSyncAt).toEqual(expect.any(String));
    expect(after.nodeCount).toBe(2);
    expect(after.summary.nodes).toBe(2);

    const runs = await readRuns(airport.id);
    expect(runs[0]).toMatchObject({ mode: 'apply', status: 'ok', added: 2, actor: 'admin' });
  });

  it('answers 502 with the redacted fetch failure and never the subscription URL', async () => {
    transport.respond = async () => {
      throw new SubscriptionFetchError('subscription returned HTTP 503');
    };
    const airport = await createAirport();

    const response = await callSync(airport.id, {});
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: { message: 'subscription returned HTTP 503' } });
    expect(text).not.toContain(SUBSCRIPTION_TOKEN);
    expect(text).not.toContain('sub.example.invalid');

    // The failure is recorded, not swallowed: the history says what happened.
    const runs = await readRuns(airport.id);
    expect(runs[0]).toMatchObject({ status: 'failed', mode: 'apply' });
    expect(runs[0]?.error).toBe('subscription returned HTTP 503');
    expect(await readNodes(airport.id)).toEqual([]);
  });

  it('answers 400 for a body no parser recognizes', async () => {
    respondWith('this is not a subscription, just a sentence');
    const airport = await createAirport();

    const response = await callSync(airport.id, {});
    expect(response.status).toBe(400);
    expect((await readJson<ErrorBody>(response)).error.message).toBe(
      'unrecognized subscription format',
    );
    expect(await readNodes(airport.id)).toEqual([]);
  });

  it('answers 409 while another sync of the same airport is running', async () => {
    // The deferred is created up front: the sync lock is taken *before* the transport is
    // called, so a deferred resolved only from inside the transport could still be unset here.
    let release: (result: FetchResult) => void = () => undefined;
    const pending = new Promise<FetchResult>((resolve) => {
      release = resolve;
    });
    transport.respond = () => pending;
    const airport = await createAirport();

    const first = callSync(airport.id, {});
    await waitForSyncToStart(airport.id);
    const second = await callSync(airport.id, {});
    expect(second.status).toBe(409);
    expect((await readJson<ErrorBody>(second)).error.message).toBe(
      'a sync for this airport is already running',
    );

    // The lock is released again, so the first call finishes normally and a retry works.
    release({
      body: SUBSCRIPTION_BODY,
      contentType: 'text/plain',
      userinfo: null,
      bytes: SUBSCRIPTION_BODY.length,
      redirectLocation: null,
    });
    expect((await first).status).toBe(200);
    expect(isSyncRunning(airport.id)).toBe(false);
    expect((await callSync(airport.id, {})).status).toBe(200);
  });

  it('answers 404 for an unknown airport and 400 for a body that is not JSON', async () => {
    respondWith(SUBSCRIPTION_BODY);
    const missing = await callSync('missing', {});
    expect(missing.status).toBe(404);
    expect((await readJson<ErrorBody>(missing)).error.message).toBe('airport not found');

    const airport = await createAirport();
    const notJson = await callSync(airport.id, 'not json at all');
    expect(notJson.status).toBe(400);
    expect((await readJson<ErrorBody>(notJson)).error.message).toMatch(/valid JSON/);
  });

  it('syncs immediately when a create asks for it', async () => {
    respondWith(SUBSCRIPTION_BODY);
    const response = await airportsRoute.POST(
      admin('/api/admin/airports', {
        body: { name: 'Alpha', subscriptionUrl: SUBSCRIPTION_URL, syncNow: true },
      }),
    );
    expect(response.status).toBe(201);
    const body = (
      await readJson<DataBody<{ airport: AirportPublic; sync: AirportSyncReport }>>(response)
    ).data;
    expect(body.sync).toMatchObject({ status: 'ok', added: 2, dryRun: false });
    // The airport is re-read after the sync, so the console never paints a stale row.
    expect(body.airport.nodeCount).toBe(2);
    expect(body.airport.lastSyncStatus).toBe('ok');
    expect(body.airport.lastSyncAt).toEqual(expect.any(String));
  });

  it('still creates the airport when the immediate sync fails', async () => {
    transport.respond = async () => {
      throw new SubscriptionFetchError('subscription fetch timed out');
    };
    const response = await airportsRoute.POST(
      admin('/api/admin/airports', {
        body: { name: 'Alpha', subscriptionUrl: SUBSCRIPTION_URL, syncNow: true },
      }),
    );
    // The airport exists; the report carries the redacted reason, which the console shows.
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(text).not.toContain(SUBSCRIPTION_TOKEN);
    const body = JSON.parse(text) as DataBody<{ airport: AirportPublic; sync: AirportSyncReport }>;
    expect(body.data.airport.nodeCount).toBe(0);
    expect(body.data.sync.status).toBe('failed');
    expect(body.data.sync.error).toBe('subscription fetch timed out');
  });
});
