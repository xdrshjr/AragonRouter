import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as credentialsRoute from '@/app/api/admin/providers/[id]/credentials/route';
import * as testOneRoute from '@/app/api/admin/providers/[id]/credentials/[credentialId]/test/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as sessionRoute from '@/app/api/admin/session/route';
import { resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import {
  readStubState,
  resetStubState,
  startStubUpstream,
  type StubHandle,
  type StubRecord,
} from './stub-harness';

/**
 * C-PROBE-INFERENCE end to end: a real socket, the real stub, the real probe.
 *
 * The point of the whole change is the pair of answers below. `/v1/models` answers 200 for
 * every one of these keys - it is free metadata - while a single real message reveals that
 * the key cannot serve anything. Before this work the pool showed all of them as healthy.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';

let stub: StubHandle;
let adminCookie = '';

function request(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  return new Request(`${BASE}${path}`, { method: init.method ?? 'POST', headers, body });
}

const admin = (path: string, init: { method?: string; body?: unknown } = {}): Request =>
  request(path, { ...init, headers: { cookie: adminCookie } });

interface Ctx {
  params: Promise<{ id: string; credentialId?: string }>;
}

const ctx = (id: string, credentialId?: string): Ctx => ({
  params: Promise.resolve(credentialId ? { id, credentialId } : { id }),
});

async function json<T>(response: Response): Promise<T> {
  return JSON.parse(await response.text()) as T;
}

interface ProbeBody {
  data: {
    credential: { id: string; health: string; lastError: string | null };
    result: {
      ok: boolean;
      inconclusive: boolean;
      health: string;
      decidedBy: string;
      message: string;
      legs: Array<{ name: string; attempted: boolean; status: number | null; model: string | null }>;
    };
  };
}

/** Create a provider whose pool holds exactly `keys`, and return its id and the key ids. */
async function makeProvider(name: string, keys: string[]): Promise<{ id: string; ids: string[] }> {
  const created = await providersRoute.POST(
    admin('/api/admin/providers', {
      body: {
        name,
        protocol: 'anthropic',
        baseUrl: stub.baseUrl,
        apiKeys: keys,
        keyStrategy: 'failover',
      },
    }),
  );
  expect(created.status).toBe(200);
  const providerId = (await json<{ data: { id: string } }>(created)).data.id;
  const list = await json<{ data: Array<{ id: string }> }>(
    await credentialsRoute.GET(
      admin(`/api/admin/providers/${providerId}/credentials`, { method: 'GET' }),
      ctx(providerId),
    ),
  );
  return { id: providerId, ids: list.data.map((entry) => entry.id) };
}

async function probe(providerId: string, credentialId: string): Promise<ProbeBody['data']> {
  const response = await testOneRoute.POST(
    admin(`/api/admin/providers/${providerId}/credentials/${credentialId}/test`),
    ctx(providerId, credentialId),
  );
  expect(response.status).toBe(200);
  return (await json<ProbeBody>(response)).data;
}

function pathsSince(records: StubRecord[]): string[] {
  return records.map((record) => `${record.method} ${record.path}`);
}

describe('the real-call leg over a real socket', () => {
  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.COOKIE_SECURE;
    delete process.env.CREDENTIAL_PROBE_INFERENCE;
    delete process.env.CREDENTIAL_PATROL_INFERENCE;
    resetDbForTests();
    resetLoginThrottle();
    stub = await startStubUpstream(20_000);

    const login = await sessionRoute.POST(
      request('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
    );
    adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);
  });

  beforeEach(async () => {
    await resetStubState(stub.baseUrl);
  });

  afterAll(async () => {
    await stub?.stop();
  });

  it('marks a key that lists models but cannot be charged as out of credit (AC-8)', async () => {
    const pool = await makeProvider('probe-exhausted', ['stub-chat-exhausted-0001']);
    const data = await probe(pool.id, pool.ids[0] as string);

    expect(data.result).toMatchObject({
      ok: false,
      inconclusive: false,
      health: 'exhausted',
      decidedBy: 'inference',
    });
    expect(data.credential.health).toBe('exhausted');
    expect(data.credential.lastError).toContain('no credit left');

    const requests = (await readStubState(stub.baseUrl)).requests;
    expect(pathsSince(requests)).toEqual(['GET /v1/models', 'POST /v1/messages']);
    // The stub answers the 402 before it reads the body, so the model the probe chose is
    // reported by the leg itself (the exact payload is pinned by the unit tests).
    expect(data.result.legs[1]?.model).toEqual(expect.any(String));
    const chat = requests[1] as StubRecord;
    expect(chat.credentialLeak).toBe(false);
    expect(chat.apiKeyValue).toBe('stub-chat-exhausted-0001');
  }, 30_000);

  it('reads a 200 that carries a Chinese quota error as out of credit', async () => {
    const pool = await makeProvider('probe-error-body', ['stub-chat-error-body-0001']);
    const data = await probe(pool.id, pool.ids[0] as string);

    expect(data.result).toMatchObject({ ok: false, health: 'exhausted', decidedBy: 'inference' });
    expect(data.credential.health).toBe('exhausted');
    expect(data.result.legs.map((leg) => leg.name)).toEqual(['models', 'inference']);
  }, 30_000);

  it('keeps a working key healthy and asks it for exactly one message', async () => {
    const pool = await makeProvider('probe-healthy', ['stub-healthy-upstream-credential']);
    const data = await probe(pool.id, pool.ids[0] as string);

    expect(data.result).toMatchObject({ ok: true, inconclusive: false, health: 'ok' });
    expect(data.result.decidedBy).toBe('inference');
    expect(data.result.legs.every((leg) => leg.attempted)).toBe(true);
    const requests = (await readStubState(stub.baseUrl)).requests;
    expect(pathsSince(requests)).toEqual(['GET /v1/models', 'POST /v1/messages']);
    expect(requests[1]?.stream).toBe(false);
  }, 30_000);

  it('does not spend a second request on a key the first leg already rejected', async () => {
    const pool = await makeProvider('probe-invalid', ['stub-invalid-0001']);
    const data = await probe(pool.id, pool.ids[0] as string);

    expect(data.result).toMatchObject({ ok: false, health: 'invalid', decidedBy: 'models' });
    expect(data.result.legs[1]?.attempted).toBe(false);
    expect(pathsSince((await readStubState(stub.baseUrl)).requests)).toEqual(['GET /v1/models']);
  }, 30_000);
});
