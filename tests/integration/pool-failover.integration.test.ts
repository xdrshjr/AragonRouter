import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as keysRoute from '@/app/api/admin/keys/route';
import * as eventsRoute from '@/app/api/admin/providers/[id]/credentials/events/route';
import * as credentialsRoute from '@/app/api/admin/providers/[id]/credentials/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as sessionRoute from '@/app/api/admin/session/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { queryAll, resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import { readStubState, startStubUpstream, type StubHandle } from './stub-harness';

/**
 * AC2-18 (IM-9): the pool's headline behaviour over real loopback sockets.
 *
 * The stub provides two upstream credentials and answers 429 for the first one. A client
 * request must still come back 200, the request log must say it took two upstream calls,
 * and the admin API must show the first key as rate limited with a timeline entry for it.
 * The same scenario runs from `scripts/test-api.ps1` against a real dev server.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';
const LIMITED_KEY = 'stub-pool-limited-upstream-credential';
const HEALTHY_KEY = 'stub-pool-healthy-upstream-credential';

let stub: StubHandle;
let adminCookie = '';
let clientKey = '';
let providerId = '';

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

const context = (id: string): { params: Promise<{ id: string }> } => ({
  params: Promise.resolve({ id }),
});

async function json<T>(response: Response): Promise<T> {
  return JSON.parse(await response.text()) as T;
}

function sendChat(): Promise<Response> {
  return messagesRoute.POST(
    request('/api/v1/messages', {
      headers: { 'x-api-key': clientKey },
      body: {
        model: 'stub-anthropic-model',
        max_tokens: 16,
        messages: [{ role: 'user', content: 'pool failover ping' }],
      },
    }),
  );
}

describe('credential pool failover (offline end-to-end)', () => {
  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.COOKIE_SECURE;
    resetDbForTests();
    resetLoginThrottle();
    stub = await startStubUpstream(20_000, { STUB_RATE_LIMIT_KEYS: LIMITED_KEY });

    const login = await sessionRoute.POST(
      request('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
    );
    adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);

    const provider = await providersRoute.POST(
      admin('/api/admin/providers', {
        body: {
          name: 'pool-failover',
          protocol: 'anthropic',
          baseUrl: stub.baseUrl,
          apiKeys: [LIMITED_KEY, HEALTHY_KEY],
          keyStrategy: 'failover',
        },
      }),
    );
    expect(provider.status).toBe(200);
    providerId = (await json<{ data: { id: string } }>(provider)).data.id;

    const key = await keysRoute.POST(admin('/api/admin/keys', { body: { name: 'pool-client' } }));
    clientKey = (await json<{ data: { key: string } }>(key)).data.key;
  }, 30_000);

  afterAll(async () => {
    await stub?.stop();
  });

  it('answers 200 although the first key is rate limited, and says it took two calls', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await sendChat();
    expect(response.status).toBe(200);
    await response.text();

    const upstream = (await readStubState(stub.baseUrl)).requests.slice(before);
    expect(upstream.map((entry) => entry.apiKeyValue)).toEqual([LIMITED_KEY, HEALTHY_KEY]);

    const logs = queryAll<{ status: number; credential_attempts: number }>(
      'SELECT status, credential_attempts FROM request_logs ORDER BY created_at DESC LIMIT 1',
    );
    expect(logs[0]).toMatchObject({ status: 200, credential_attempts: 2 });
  });

  it('shows the limited key as rate limited, with a timeline entry for it', async () => {
    const list = await json<{ data: Array<{ label: string; health: string; availability: string }> }>(
      await credentialsRoute.GET(
        admin(`/api/admin/providers/${providerId}/credentials`, { method: 'GET' }),
        context(providerId),
      ),
    );
    expect(list.data.map((entry) => [entry.health, entry.availability])).toEqual([
      ['rate_limited', 'cooling'],
      ['ok', 'available'],
    ]);

    const events = await json<{
      data: Array<{ kind: string; fromHealth: string; toHealth: string; actor: string; status: number }>;
    }>(
      await eventsRoute.GET(
        admin(`/api/admin/providers/${providerId}/credentials/events`, { method: 'GET' }),
        context(providerId),
      ),
    );
    const limited = events.data.find((entry) => entry.toHealth === 'rate_limited');
    expect(limited).toMatchObject({
      kind: 'health_changed',
      fromHealth: 'unknown',
      actor: 'system:traffic',
      status: 429,
    });
  });

  it('keeps serving from the healthy key while the other one cools down', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await sendChat();
    expect(response.status).toBe(200);
    await response.text();
    const upstream = (await readStubState(stub.baseUrl)).requests.slice(before);
    // The cooling key is tried last, so one call is enough.
    expect(upstream.map((entry) => entry.apiKeyValue)).toEqual([HEALTHY_KEY]);
  });
});
