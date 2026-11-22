import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as adminConfig from '@/app/api/admin/billing/config/route';
import * as adminConfigTest from '@/app/api/admin/billing/config/test/route';
import * as adminEvents from '@/app/api/admin/billing/events/route';
import * as adminOrderRefund from '@/app/api/admin/billing/orders/[id]/mark-refunded/route';
import * as adminOrderRequery from '@/app/api/admin/billing/orders/[id]/requery/route';
import * as adminOrder from '@/app/api/admin/billing/orders/[id]/route';
import * as adminOrdersExport from '@/app/api/admin/billing/orders/export/route';
import * as adminOrders from '@/app/api/admin/billing/orders/route';
import * as adminOverview from '@/app/api/admin/billing/overview/route';
import * as adminPlan from '@/app/api/admin/billing/plans/[id]/route';
import * as adminPlans from '@/app/api/admin/billing/plans/route';
import * as adminSub from '@/app/api/admin/billing/subscriptions/[userId]/route';
import * as adminSubsExport from '@/app/api/admin/billing/subscriptions/export/route';
import * as adminSubs from '@/app/api/admin/billing/subscriptions/route';
import * as adminUser from '@/app/api/admin/users/[id]/route';
import * as publicPlans from '@/app/api/billing/plans/route';
import * as mockPay from '@/app/api/me/orders/[id]/mock-pay/route';
import * as myOrder from '@/app/api/me/orders/[id]/route';
import * as myOrders from '@/app/api/me/orders/route';
import * as myCancel from '@/app/api/me/subscription/cancel/route';
import * as myQuote from '@/app/api/me/subscription/quote/route';
import * as mySub from '@/app/api/me/subscription/route';
import * as v1Plan from '@/app/api/v1/plan/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { queryAll } from '@/lib/db';
import { getSubscription } from '@/lib/billing/subscriptions';
import { authorizePlanUsage } from '@/lib/billing/entitlement';
import { updatePlan } from '@/lib/billing/plans';
import { adminHeaders, jsonRequest, memberHeaders, readJson, routeContext } from '../test-helpers';
import { enableZPay, keyFor, member, setupBilling, stubGateway, ZPAY_KEY } from './fixtures';

const BASE = 'http://localhost';
let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});
afterEach(() => vi.unstubAllGlobals());

type Handler = (request: Request, context?: unknown) => Promise<Response>;
interface Case {
  name: string;
  handler: Handler;
  method: string;
  url: string;
  body?: unknown;
  ctx?: Record<string, string>;
}

const ID = { id: 'x' };
const ADMIN_CASES: Case[] = [
  {
    name: 'config GET',
    handler: adminConfig.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/config',
  },
  {
    name: 'config PATCH',
    handler: adminConfig.PATCH as unknown as Handler,
    method: 'PATCH',
    url: '/api/admin/billing/config',
    body: {},
  },
  {
    name: 'config test',
    handler: adminConfigTest.POST as unknown as Handler,
    method: 'POST',
    url: '/api/admin/billing/config/test',
    body: {},
  },
  {
    name: 'plans GET',
    handler: adminPlans.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/plans',
  },
  {
    name: 'plan PATCH',
    handler: adminPlan.PATCH as unknown as Handler,
    method: 'PATCH',
    url: '/api/admin/billing/plans/basic',
    body: {},
    ctx: { id: 'basic' },
  },
  {
    name: 'subs GET',
    handler: adminSubs.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/subscriptions',
  },
  {
    name: 'subs POST',
    handler: adminSubs.POST as unknown as Handler,
    method: 'POST',
    url: '/api/admin/billing/subscriptions',
    body: {},
  },
  {
    name: 'sub GET',
    handler: adminSub.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/subscriptions/x',
    ctx: { userId: 'x' },
  },
  {
    name: 'sub PATCH',
    handler: adminSub.PATCH as unknown as Handler,
    method: 'PATCH',
    url: '/api/admin/billing/subscriptions/x',
    body: {},
    ctx: { userId: 'x' },
  },
  {
    name: 'sub DELETE',
    handler: adminSub.DELETE as unknown as Handler,
    method: 'DELETE',
    url: '/api/admin/billing/subscriptions/x',
    ctx: { userId: 'x' },
  },
  {
    name: 'orders export',
    handler: adminOrdersExport.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/orders/export',
  },
  {
    name: 'subscriptions export',
    handler: adminSubsExport.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/subscriptions/export',
  },
  {
    name: 'orders GET',
    handler: adminOrders.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/orders',
  },
  {
    name: 'order GET',
    handler: adminOrder.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/orders/x',
    ctx: ID,
  },
  {
    name: 'order requery',
    handler: adminOrderRequery.POST as unknown as Handler,
    method: 'POST',
    url: '/api/admin/billing/orders/x/requery',
    body: {},
    ctx: ID,
  },
  {
    name: 'order refund',
    handler: adminOrderRefund.POST as unknown as Handler,
    method: 'POST',
    url: '/api/admin/billing/orders/x/mark-refunded',
    body: {},
    ctx: ID,
  },
  {
    name: 'overview',
    handler: adminOverview.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/overview',
  },
  {
    name: 'events',
    handler: adminEvents.GET as unknown as Handler,
    method: 'GET',
    url: '/api/admin/billing/events',
  },
];
const MEMBER_CASES: Case[] = [
  {
    name: 'my subscription',
    handler: mySub.GET as unknown as Handler,
    method: 'GET',
    url: '/api/me/subscription',
  },
  {
    name: 'my quote',
    handler: myQuote.GET as unknown as Handler,
    method: 'GET',
    url: '/api/me/subscription/quote?plan=basic',
  },
  {
    name: 'my cancel',
    handler: myCancel.POST as unknown as Handler,
    method: 'POST',
    url: '/api/me/subscription/cancel',
    body: { confirm: true },
  },
  {
    name: 'my orders GET',
    handler: myOrders.GET as unknown as Handler,
    method: 'GET',
    url: '/api/me/orders',
  },
  {
    name: 'my orders POST',
    handler: myOrders.POST as unknown as Handler,
    method: 'POST',
    url: '/api/me/orders',
    body: { planId: 'basic' },
  },
  {
    name: 'my order GET',
    handler: myOrder.GET as unknown as Handler,
    method: 'GET',
    url: '/api/me/orders/x',
    ctx: ID,
  },
  {
    name: 'my order DELETE',
    handler: myOrder.DELETE as unknown as Handler,
    method: 'DELETE',
    url: '/api/me/orders/x',
    ctx: ID,
  },
  {
    name: 'mock pay',
    handler: mockPay.POST as unknown as Handler,
    method: 'POST',
    url: '/api/me/orders/x/mock-pay',
    body: { outcome: 'success' },
    ctx: ID,
  },
];

function call(c: Case, headers: Record<string, string> = {}): Promise<Response> {
  const request = jsonRequest(`${BASE}${c.url}`, { method: c.method, body: c.body, headers });
  return (c.handler as unknown as (r: Request, x?: unknown) => Promise<Response>)(
    request,
    c.ctx ? routeContext(c.ctx) : undefined,
  );
}

describe('guard matrix', () => {
  it.each(ADMIN_CASES)('admin route $name: guest 401, member 403', async (c) => {
    expect((await call(c)).status).toBe(401);
    expect((await call(c, memberHeaders(member()))).status).toBe(403);
  });

  it.each(ADMIN_CASES)('admin route $name: an administrator passes the guard', async (c) => {
    const response = await call(c, adminHeaders());
    expect([401, 403]).not.toContain(response.status);
  });

  it.each(MEMBER_CASES)('member route $name: guest 401', async (c) => {
    expect((await call(c)).status).toBe(401);
  });

  it.each(MEMBER_CASES)('member route $name: a member passes the guard', async (c) => {
    expect([401, 403]).not.toContain((await call(c, memberHeaders(member()))).status);
  });

  it('a cross-site text/plain cookie POST cannot create a subscription or pay (RW-1)', async () => {
    const user = member();
    const headers = {
      ...adminHeaders(),
      'content-type': 'text/plain',
      'sec-fetch-site': 'same-site',
    };
    const response = await adminSubs.POST(
      new Request(`${BASE}/api/admin/billing/subscriptions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId: user.id, planId: 'enterprise', periodEnd: null }),
      }),
    );
    expect(response.status).toBe(401);
    expect(getSubscription(user.id)).toBeNull();
    const memberPay = await myOrders.POST(
      new Request(`${BASE}/api/me/orders`, {
        method: 'POST',
        headers: {
          ...memberHeaders(user),
          'content-type': 'text/plain',
          'sec-fetch-site': 'cross-site',
        },
        body: JSON.stringify({ planId: 'basic' }),
      }),
    );
    expect(memberPay.status).toBe(401);
  });

  it('the public catalogue needs no session, lists four plans and never reveals the payment mode (RV-8)', async () => {
    const response = await publicPlans.GET();
    const body = await readJson<{ data: { plans: Array<{ id: string }>; currency: string } }>(
      response,
    );
    expect(body.data.plans.map((p) => p.id)).toEqual(['free', 'basic', 'advanced', 'enterprise']);
    expect(JSON.stringify(body)).not.toMatch(/paymentMode|mock|zpay|payment/i);
  });
});

describe('the member purchase flow through the handlers (AC-2, AC-3)', () => {
  it('quote -> order -> mock cashier success -> subscription, tier and key plan view', async () => {
    const user = member();
    const headers = memberHeaders(user);
    const key = keyFor(user.id);

    const quote = await readJson<{ data: { action: string; payableCents: number } }>(
      await myQuote.GET(
        new Request(`${BASE}/api/me/subscription/quote?plan=advanced&periods=1`, { headers }),
      ),
    );
    expect(quote.data).toMatchObject({ action: 'new', payableCents: 20 });

    const created = await myOrders.POST(
      jsonRequest(`${BASE}/api/me/orders`, { body: { planId: 'advanced', periods: 1 }, headers }),
    );
    expect(created.status).toBe(201);
    const { order, pay } = (
      await readJson<{ data: { order: { id: string; status: string }; pay: { kind: string } } }>(
        created,
      )
    ).data;
    expect(pay.kind).toBe('mock');
    expect(order.status).toBe('pending');

    const paid = await mockPay.POST(
      jsonRequest(`${BASE}/api/me/orders/${order.id}/mock-pay`, {
        body: { outcome: 'success' },
        headers,
      }),
      routeContext({ id: order.id }),
    );
    expect(paid.status).toBe(200);
    const mine = await readJson<{
      data: {
        plan: { id: string };
        subscription: { status: string };
        actions: { canUpgradeTo: string[]; canRenew: boolean };
      };
    }>(await mySub.GET(new Request(`${BASE}/api/me/subscription`, { headers })));
    expect(mine.data.plan.id).toBe('advanced');
    expect(mine.data.subscription.status).toBe('active');
    expect(mine.data.actions).toMatchObject({ canUpgradeTo: ['enterprise'], canRenew: true });

    const planView = await readJson<{
      data: { plan: { id: string }; limits: { requests: number }; exempt: boolean };
    }>(await v1Plan.GET(new Request(`${BASE}/api/v1/plan`, { headers: { 'x-api-key': key.key } })));
    expect(planView.data).toMatchObject({
      plan: { id: 'advanced' },
      limits: { requests: 50000 },
      exempt: false,
    });
  });

  it('the failure and cancel branches create no subscription', async () => {
    const user = member();
    const headers = memberHeaders(user);
    const create = async () =>
      (
        await readJson<{ data: { order: { id: string } } }>(
          await myOrders.POST(
            jsonRequest(`${BASE}/api/me/orders`, { body: { planId: 'basic' }, headers }),
          ),
        )
      ).data.order.id;
    const first = await create();
    const failed = await mockPay.POST(
      jsonRequest(`${BASE}/x`, { body: { outcome: 'fail' }, headers }),
      routeContext({ id: first }),
    );
    expect(
      (await readJson<{ data: { order: { status: string } } }>(failed)).data.order.status,
    ).toBe('failed');
    const second = await create();
    const cancelled = await myOrder.DELETE(
      new Request(`${BASE}/x`, { method: 'DELETE', headers }),
      routeContext({ id: second }),
    );
    expect(
      (await readJson<{ data: { order: { status: string } } }>(cancelled)).data.order.status,
    ).toBe('cancelled');
    expect(getSubscription(user.id)).toBeNull();
    const again = await myOrder.DELETE(
      new Request(`${BASE}/x`, { method: 'DELETE', headers }),
      routeContext({ id: second }),
    );
    expect(again.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(again)).error.code).toBe(
      'order_not_cancellable',
    );
  });

  it("someone else's order is a 404 on every member route", async () => {
    const owner = member('owner-1');
    const other = member('other-1');
    const created = await myOrders.POST(
      jsonRequest(`${BASE}/api/me/orders`, {
        body: { planId: 'basic' },
        headers: memberHeaders(owner),
      }),
    );
    const id = (await readJson<{ data: { order: { id: string } } }>(created)).data.order.id;
    const headers = memberHeaders(other);
    expect(
      (await myOrder.GET(new Request(`${BASE}/x`, { headers }), routeContext({ id }))).status,
    ).toBe(404);
    expect(
      (
        await myOrder.DELETE(
          new Request(`${BASE}/x`, { method: 'DELETE', headers }),
          routeContext({ id }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await mockPay.POST(
          jsonRequest(`${BASE}/x`, { body: { outcome: 'success' }, headers }),
          routeContext({ id }),
        )
      ).status,
    ).toBe(404);
  });

  it('administrators are told they need no subscription (403 admin_not_billable)', async () => {
    const response = await myOrders.POST(
      jsonRequest(`${BASE}/api/me/orders`, { body: { planId: 'basic' }, headers: adminHeaders() }),
    );
    expect(response.status).toBe(403);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe(
      'admin_not_billable',
    );
  });

  it('stable error codes on bad input', async () => {
    const headers = memberHeaders(member());
    const post = async (body: unknown) =>
      readJson<{ error: { code: string } }>(
        await myOrders.POST(jsonRequest(`${BASE}/api/me/orders`, { body, headers })),
      );
    expect((await post({ planId: 'nope' })).error.code).toBe('invalid_plan');
    expect((await post({ planId: 'basic', periods: 99 })).error.code).toBe('invalid_periods');
    expect((await post({ planId: 'free' })).error.code).toBe('plan_not_purchasable');
    const cancel = await myCancel.POST(
      jsonRequest(`${BASE}/x`, { body: { confirm: true }, headers }),
    );
    expect((await readJson<{ error: { code: string } }>(cancel)).error.code).toBe(
      'nothing_to_cancel',
    );
    expect((await myCancel.POST(jsonRequest(`${BASE}/x`, { body: {}, headers }))).status).toBe(400);
  });
});

describe('the plan gate on the relay entry point (AC-9, B-8)', () => {
  it('answers 429 and never reaches an upstream when the monthly limit is spent', async () => {
    const user = member();
    const key = keyFor(user.id);
    updatePlan('free', { monthlyRequestLimit: 1, rpmLimit: 0 }, 'a');
    const upstream = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const send = () =>
      messagesRoute.POST(
        jsonRequest(`${BASE}/api/v1/messages`, {
          body: {
            model: 'unknown-model',
            max_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          },
          headers: { 'x-api-key': key.key },
        }),
      );
    // Spend the single request the way a successful call would (a 5xx from the relay would
    // be refunded, which is its own rule).
    expect(
      authorizePlanUsage(
        new Request(`${BASE}/api/v1/messages`),
        { id: key.id, ownerUserId: user.id },
        'm',
      ).ok,
    ).toBe(true);
    const second = await send();
    expect(second.status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
    expect((await second.json()) as { error: { message: string } }).toMatchObject({
      error: { message: expect.stringContaining('plan_quota_exceeded') },
    });
  });
});

describe('account deletion (B-12)', () => {
  it('removes subscription and usage but keeps orders and events with the username snapshot', async () => {
    const user = member('doomed-user');
    const headers = memberHeaders(user);
    const created = await myOrders.POST(
      jsonRequest(`${BASE}/api/me/orders`, { body: { planId: 'basic' }, headers }),
    );
    const id = (await readJson<{ data: { order: { id: string } } }>(created)).data.order.id;
    await mockPay.POST(
      jsonRequest(`${BASE}/x`, { body: { outcome: 'success' }, headers }),
      routeContext({ id }),
    );
    keyFor(user.id);
    const response = await adminUser.DELETE(
      new Request(`${BASE}/x`, { method: 'DELETE', headers: adminHeaders() }),
      routeContext({ id: user.id }),
    );
    expect(response.status).toBe(200);
    expect(queryAll('SELECT user_id FROM subscriptions WHERE user_id = ?', [user.id])).toHaveLength(
      0,
    );
    expect(queryAll('SELECT user_id FROM plan_usage WHERE user_id = ?', [user.id])).toHaveLength(0);
    expect(
      queryAll('SELECT username_snapshot FROM payment_orders WHERE user_id = ?', [user.id]),
    ).toEqual([{ username_snapshot: 'doomed-user' }]);
    expect(
      queryAll('SELECT id FROM subscription_events WHERE user_id = ?', [user.id]).length,
    ).toBeGreaterThan(0);
  });
});

describe('secret leak sweep (B-4, AC-12)', () => {
  it('no billing response or stored event ever contains the ZPay key', async () => {
    stubGateway();
    enableZPay(adminId);
    const headers = adminHeaders();
    const userHeaders = memberHeaders(member());
    const bodies: string[] = [];
    const take = async (response: Response) => {
      bodies.push(await response.text());
    };
    await take(await adminConfig.GET(new Request(`${BASE}/c`, { headers })));
    await take(
      await adminConfig.PATCH(
        jsonRequest(`${BASE}/c`, {
          method: 'PATCH',
          body: { orderTtlMinutes: 40, zpay: { key: ZPAY_KEY } },
          headers,
        }),
      ),
    );
    await take(
      await adminConfig.PATCH(
        jsonRequest(`${BASE}/c`, { method: 'PATCH', body: { zpay: { key: null } }, headers }),
      ),
    );
    await take(await adminConfigTest.POST(jsonRequest(`${BASE}/t`, { body: {}, headers })));
    await take(
      await myOrders.POST(
        jsonRequest(`${BASE}/o`, {
          body: { planId: 'basic', payType: 'alipay' },
          headers: userHeaders,
        }),
      ),
    );
    await take(await adminEvents.GET(new Request(`${BASE}/e`, { headers })));
    await take(await adminOverview.GET(new Request(`${BASE}/v`, { headers })));
    await take(await adminOrders.GET(new Request(`${BASE}/o`, { headers })));
    for (const body of bodies) expect(body).not.toContain(ZPAY_KEY);
    const stored =
      JSON.stringify(queryAll('SELECT * FROM subscription_events')) +
      JSON.stringify(queryAll('SELECT * FROM payment_orders'));
    expect(stored).not.toContain(ZPAY_KEY);
  });
});
