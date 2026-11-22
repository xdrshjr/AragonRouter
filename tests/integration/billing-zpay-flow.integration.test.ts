import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as configRoute from '@/app/api/admin/billing/config/route';
import * as sessionRoute from '@/app/api/admin/session/route';
import * as ordersRoute from '@/app/api/me/orders/route';
import * as orderRoute from '@/app/api/me/orders/[id]/route';
import * as subRoute from '@/app/api/me/subscription/route';
import * as notifyRoute from '@/app/api/billing/zpay/notify/route';
import { queryAll } from '@/lib/db';
import { resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import { createMemberUser, memberHeaders } from '../unit/test-helpers';
import { notifyQuery, startZPayStub, STUB_KEY, STUB_PID, type ZPayStub } from './billing-harness';

/**
 * AC-4 / AC-5 / AC-6 / R1 end to end against a loopback ZPay over real sockets: configure, switch
 * to real payments, take a QR order, answer the signed GET notification, and prove that a
 * forged amount or a dead gateway never opens a subscription.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';
let zpay: ZPayStub;
let adminCookie = '';
let memberCookie = '';
let memberId = '';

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

interface OrderBody {
  data: {
    order: { id: string; outTradeNo: string; amountCents: number; status: string };
    pay: { kind: string; imgUrl?: string };
  };
}

async function placeOrder(planId = 'basic'): Promise<OrderBody['data']> {
  const response = await ordersRoute.POST(
    asMember('/api/me/orders', { body: { planId, periods: 1, payType: 'alipay' } }),
  );
  expect(response.status).toBe(201);
  return (await json<OrderBody>(response)).data;
}

const planOfMember = async (): Promise<string> =>
  (
    await json<{ data: { plan: { id: string } } }>(
      await subRoute.GET(asMember('/api/me/subscription', { method: 'GET' })),
    )
  ).data.plan.id;

async function notify(query: string): Promise<string> {
  return (await notifyRoute.GET(new Request(`${BASE}/api/billing/zpay/notify?${query}`))).text();
}

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
  process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
  process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.COOKIE_SECURE;
  resetDbForTests();
  resetLoginThrottle();
  zpay = await startZPayStub();
  const login = await sessionRoute.POST(
    req('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
  );
  adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);
  const member = createMemberUser('payer-1');
  memberId = member.id;
  memberCookie = String(memberHeaders(member).cookie);
}, 30_000);

afterAll(async () => {
  await zpay?.stop();
});

describe('configuring real payments', () => {
  it('refuses to switch while incomplete, then needs the confirmation word', async () => {
    const incomplete = await configRoute.PATCH(
      asAdmin('/api/admin/billing/config', {
        method: 'PATCH',
        body: { paymentMode: 'zpay', confirm: 'ZPAY' },
      }),
    );
    expect(incomplete.status).toBe(400);
    expect(
      (await json<{ error: { code: string; missing: string[] } }>(incomplete)).error,
    ).toMatchObject({ code: 'billing_not_configured' });
    const unconfirmed = await configRoute.PATCH(
      asAdmin('/api/admin/billing/config', {
        method: 'PATCH',
        body: {
          paymentMode: 'zpay',
          siteUrl: 'https://router.example.com',
          zpay: { apiUrl: zpay.baseUrl, pid: STUB_PID, key: STUB_KEY },
        },
      }),
    );
    expect((await json<{ error: { code: string } }>(unconfirmed)).error.code).toBe(
      'confirmation_required',
    );
    const done = await configRoute.PATCH(
      asAdmin('/api/admin/billing/config', {
        method: 'PATCH',
        body: {
          paymentMode: 'zpay',
          confirm: 'ZPAY',
          siteUrl: 'https://router.example.com',
          zpay: { apiUrl: zpay.baseUrl, pid: STUB_PID, key: STUB_KEY },
        },
      }),
    );
    expect(done.status).toBe(200);
    const text = JSON.stringify(await json(done));
    expect(text).not.toContain(STUB_KEY);
    expect(text).toContain('keyConfigured');
  });
});

describe('a real payment', () => {
  it('returns a QR order and opens the subscription on the signed notification, exactly once', async () => {
    const { order, pay } = await placeOrder('basic');
    expect(pay).toMatchObject({ kind: 'qr', imgUrl: 'https://pay.stub/i.png' });
    expect(zpay.created.at(-1)).toMatchObject({ type: 'alipay', money: '0.10' });
    expect(zpay.created.at(-1)).not.toHaveProperty('return_url');
    expect(await planOfMember()).toBe('free');

    zpay.paid.set(order.outTradeNo, '0.10');
    expect(await notify(notifyQuery(order))).toBe('success');
    expect(await notify(notifyQuery(order))).toBe('success');
    expect(await planOfMember()).toBe('basic');
    expect(queryAll("SELECT id FROM subscription_events WHERE kind = 'activated'")).toHaveLength(1);
    const polled = await json<{ data: { order: { status: string } } }>(
      await orderRoute.GET(
        asMember(`/api/me/orders/${order.id}`, { method: 'GET' }),
        idContext(order.id),
      ),
    );
    expect(polled.data.order.status).toBe('paid');
  });

  it('rejects a tampered amount and a forged signature without opening anything', async () => {
    const { order } = await placeOrder('advanced');
    zpay.paid.set(order.outTradeNo, '0.20');
    expect(await notify(notifyQuery(order, { money: '0.01' }))).toBe('fail');
    expect(await notify(`${notifyQuery(order)}&x=1`)).toBe('fail');
    expect(
      await notify(notifyQuery(order).replace(/sign=[0-9a-f]{32}/, `sign=${'0'.repeat(32)}`)),
    ).toBe('fail');
    expect(await planOfMember()).toBe('basic');
  });

  it('settles through the polling path when the notification never arrives', async () => {
    const { order } = await placeOrder('advanced');
    // an upgrade from Basic: the credit for the unused days is deducted from the 0.20 list price
    expect(order.amountCents).toBeLessThan(20);
    zpay.paid.set(order.outTradeNo, (order.amountCents / 100).toFixed(2));
    const polled = await json<{ data: { order: { status: string } } }>(
      await orderRoute.GET(
        asMember(`/api/me/orders/${order.id}`, { method: 'GET' }),
        idContext(order.id),
      ),
    );
    expect(polled.data.order.status).toBe('paid');
    expect(await planOfMember()).toBe('advanced');
  });

  it('answers 502 and creates no subscription when the gateway is down (R1)', async () => {
    zpay.down = true;
    const response = await ordersRoute.POST(
      asMember('/api/me/orders', { body: { planId: 'enterprise', periods: 1, payType: 'alipay' } }),
    );
    expect(response.status).toBe(502);
    expect((await json<{ error: { code: string } }>(response)).error.code).toBe(
      'payment_gateway_unavailable',
    );
    expect(await planOfMember()).toBe('advanced');
    expect(
      queryAll("SELECT id FROM payment_orders WHERE status = 'failed' AND user_id = ?", [memberId]),
    ).toHaveLength(1);
    zpay.down = false;
  });
});
