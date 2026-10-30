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
 * AC3-5 end to end: a key without permission for the requested model is skipped, not
 * punished. The stub answers 403 `permission_error` for the first key; the client still
 * gets 200 from the second, and the first key's health, cooldown and timeline stay clean.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';
const DENIED_KEY = 'stub-model-denied-upstream-credential';
const ALLOWED_KEY = 'stub-pool-allowed-upstream-credential';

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

describe('model_denied rotation (offline end-to-end)', () => {
  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.COOKIE_SECURE;
    resetDbForTests();
    resetLoginThrottle();
    stub = await startStubUpstream(20_000);

    const login = await sessionRoute.POST(
      request('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
    );
    adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);

    const provider = await providersRoute.POST(
      admin('/api/admin/providers', {
        body: {
          name: 'pool-model-denied',
          protocol: 'anthropic',
          baseUrl: stub.baseUrl,
          apiKeys: [DENIED_KEY, ALLOWED_KEY],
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

  it('serves from the second key and leaves the first key untouched', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await sendChat();
    expect(response.status).toBe(200);
    await response.text();

    const upstream = (await readStubState(stub.baseUrl)).requests.slice(before);
    expect(upstream.map((entry) => entry.apiKeyValue)).toEqual([DENIED_KEY, ALLOWED_KEY]);

    const list = await json<{ data: Array<{ health: string; availability: string }> }>(
      await credentialsRoute.GET(
        admin(`/api/admin/providers/${providerId}/credentials`, { method: 'GET' }),
        context(providerId),
      ),
    );
    expect(list.data.map((entry) => [entry.health, entry.availability])).toEqual([
      ['unknown', 'available'],
      ['ok', 'available'],
    ]);

    const events = await json<{ data: Array<{ label: string; toHealth: string | null }> }>(
      await eventsRoute.GET(
        admin(`/api/admin/providers/${providerId}/credentials/events`, { method: 'GET' }),
        context(providerId),
      ),
    );
    expect(events.data.filter((entry) => entry.toHealth === 'invalid')).toEqual([]);
  });

  it('keeps asking the first key first: nothing about it was remembered', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await sendChat();
    expect(response.status).toBe(200);
    await response.text();
    const upstream = (await readStubState(stub.baseUrl)).requests.slice(before);
    expect(upstream.map((entry) => entry.apiKeyValue)).toEqual([DENIED_KEY, ALLOWED_KEY]);
  });
});
