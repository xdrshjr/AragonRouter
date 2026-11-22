import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as keysRoute from '@/app/api/admin/keys/route';
import * as planRoute from '@/app/api/admin/billing/plans/[id]/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as sessionRoute from '@/app/api/admin/session/route';
import * as mockPayRoute from '@/app/api/me/orders/[id]/mock-pay/route';
import * as ordersRoute from '@/app/api/me/orders/route';
import * as quoteRoute from '@/app/api/me/subscription/quote/route';
import * as subRoute from '@/app/api/me/subscription/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import * as planViewRoute from '@/app/api/v1/plan/route';
import { resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import { createMemberUser, memberHeaders } from '../unit/test-helpers';
import { readStubState, startStubUpstream, type StubHandle } from './stub-harness';

/**
 * AC-2 / AC-3 / AC-9 end to end with nothing configured: a member walks quote -> order ->
 * simulated cashier -> plan, then uses an `ar-` key whose limits follow the plan. A call over
 * the monthly limit is a 429 and the stub upstream sees nothing.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';
let stub: StubHandle;
let adminCookie = '';
let memberCookie = '';
let memberKey = '';

const req = (
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) => {
  const headers = { ...(init.headers ?? {}) };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`${BASE}${path}`, {
    method: init.method ?? 'POST',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
};
const asAdmin = (path: string, init: { method?: string; body?: unknown } = {}) =>
  req(path, { ...init, headers: { cookie: adminCookie } });
const asMember = (path: string, init: { method?: string; body?: unknown } = {}) =>
  req(path, { ...init, headers: { cookie: memberCookie } });
const json = async <T>(response: Response): Promise<T> => JSON.parse(await response.text()) as T;
const idContext = (id: string) => ({ params: Promise.resolve({ id }) });

function chat(): Promise<Response> {
  return messagesRoute.POST(
    req('/api/v1/messages', {
      headers: { 'x-api-key': memberKey },
      body: {
        model: 'stub-anthropic-model',
        max_tokens: 8,
        messages: [{ role: 'user', content: 'hi' }],
      },
    }),
  );
}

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
    req('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
  );
  adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);
  await providersRoute.POST(
    asAdmin('/api/admin/providers', {
      body: {
        name: 'billing-stub',
        protocol: 'anthropic',
        baseUrl: stub.baseUrl,
        apiKeys: ['stub-anthropic-upstream-credential'],
      },
    }),
  );
  const member = createMemberUser('walker-1');
  memberCookie = String(memberHeaders(member).cookie);
  const created = await meKeysRoute.POST(asMember('/api/me/keys', { body: { name: 'walker' } }));
  memberKey = (await json<{ data: { key: string } }>(created)).data.key;
}, 30_000);

afterAll(async () => {
  await stub?.stop();
});

describe('mock payment end to end', () => {
  it('starts on the free plan with the default catalogue prices', async () => {
    const view = await json<{
      data: { plan: { id: string }; payment: { mode: string }; limits: { requests: number } };
    }>(await subRoute.GET(asMember('/api/me/subscription', { method: 'GET' })));
    expect(view.data).toMatchObject({
      plan: { id: 'free' },
      payment: { mode: 'mock' },
      limits: { requests: 1000 },
    });
    const quote = await json<{ data: { payableCents: number } }>(
      await quoteRoute.GET(
        asMember('/api/me/subscription/quote?plan=advanced&periods=1', { method: 'GET' }),
      ),
    );
    expect(quote.data.payableCents).toBe(20);
  });

  it('buys Advanced through the simulated cashier and the tier follows', async () => {
    const created = await json<{ data: { order: { id: string }; pay: { kind: string } } }>(
      await ordersRoute.POST(
        asMember('/api/me/orders', { body: { planId: 'advanced', periods: 1 } }),
      ),
    );
    expect(created.data.pay.kind).toBe('mock');
    const id = created.data.order.id;
    const paid = await mockPayRoute.POST(
      asMember(`/api/me/orders/${id}/mock-pay`, { body: { outcome: 'success' } }),
      idContext(id),
    );
    expect(paid.status).toBe(200);
    const view = await json<{
      data: { plan: { id: string; tier: string }; subscription: { status: string } };
    }>(await subRoute.GET(asMember('/api/me/subscription', { method: 'GET' })));
    expect(view.data.plan).toMatchObject({ id: 'advanced', tier: 'premium' });
    expect(view.data.subscription.status).toBe('active');
    const models = await meModelsRoute.GET(asMember('/api/me/models', { method: 'GET' }));
    expect(models.status).toBe(200);
  });

  it('serves a call and counts it in the key plan view', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await chat();
    expect(response.status).toBe(200);
    await response.text();
    expect((await readStubState(stub.baseUrl)).count).toBe(before + 1);
    const view = await json<{
      data: { plan: { id: string }; usage: { requests: number }; exempt: boolean };
    }>(
      await planViewRoute.GET(
        req('/api/v1/plan', { method: 'GET', headers: { 'x-api-key': memberKey } }),
      ),
    );
    expect(view.data).toMatchObject({ plan: { id: 'advanced' }, exempt: false });
    expect(view.data.usage.requests).toBe(1);
  });

  it('applies a lowered limit at once: 429 and the upstream sees nothing more', async () => {
    const patched = await planRoute.PATCH(
      asAdmin('/api/admin/billing/plans/advanced', {
        method: 'PATCH',
        body: { monthlyRequestLimit: 2, rpmLimit: 0 },
      }),
      idContext('advanced'),
    );
    expect(patched.status).toBe(200);
    expect((await chat()).status).toBe(200); // the 2nd of 2
    const upstreamCalls = (await readStubState(stub.baseUrl)).count;
    const refused = await chat();
    expect(refused.status).toBe(429);
    const body = await json<{ type: string; error: { type: string; message: string } }>(refused);
    expect(body).toMatchObject({ type: 'error', error: { type: 'rate_limit_error' } });
    expect(body.error.message).toMatch(/^plan_quota_exceeded/);
    expect((await readStubState(stub.baseUrl)).count).toBe(upstreamCalls);
  });

  it('exempts an administrator-owned system key from every limit', async () => {
    const sys = await json<{ data: { key: string } }>(
      await keysRoute.POST(
        asAdmin('/api/admin/keys', { body: { name: 'system', ownerUserId: null } }),
      ),
    );
    for (let i = 0; i < 4; i += 1) {
      const response = await messagesRoute.POST(
        req('/api/v1/messages', {
          headers: { 'x-api-key': sys.data.key },
          body: {
            model: 'stub-anthropic-model',
            max_tokens: 8,
            messages: [{ role: 'user', content: 'hi' }],
          },
        }),
      );
      expect(response.status).toBe(200);
      await response.text();
    }
  });
});
