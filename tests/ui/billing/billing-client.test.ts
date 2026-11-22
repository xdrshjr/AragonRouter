/**
 * The billing client: the exact URL, method and body of every call, the envelopes it unwraps,
 * and the two things a panel cannot defend against on its own - integer cents / epoch
 * milliseconds pass through untouched, and the ZPay secret only ever travels outward.
 *
 * `fetch` is a recorder; no server is involved (the routes are the other side's contract).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  buildAdminEventsQuery,
  buildAdminOrdersQuery,
  buildAdminSubscriptionsQuery,
  buildMyOrdersQuery,
  buildQuoteQuery,
  cancelMyOrder,
  cancelMySubscription,
  createMyOrder,
  getAdminSubscription,
  getBillingConfig,
  getBillingOverview,
  getMyOrder,
  getMySubscription,
  getSubscriptionQuote,
  grantSubscription,
  listAdminOrders,
  listAdminPlans,
  listAdminSubscriptions,
  listBillingEvents,
  listMyOrders,
  listPlanCards,
  markAdminOrderRefunded,
  mockPayOrder,
  requeryAdminOrder,
  revokeAdminSubscription,
  testBillingConnection,
  updateAdminPlan,
  updateAdminSubscription,
  updateBillingConfig,
} from '@/components/console/api';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
} from '@/components/console/session-expiry';
import { NOW, mySubscription, orderView } from './support/fixtures';

interface Recorded {
  url: string;
  init: RequestInit | undefined;
}

const calls: Recorded[] = [];

function respondWith(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return new Response(status === 204 ? null : text, {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

function last(): Recorded {
  const call = calls[calls.length - 1];
  if (!call) throw new Error('no fetch call was recorded');
  return call;
}

function bodyOf(call: Recorded): unknown {
  return call.init?.body === undefined ? undefined : JSON.parse(String(call.init.body));
}

beforeEach(() => {
  calls.length = 0;
  resetSessionExpiredListeners();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSessionExpiredListeners();
});

describe('the public catalog', () => {
  it('reads /api/billing/plans without a body and returns the cards', async () => {
    respondWith({
      data: {
        currency: 'CNY',
        plans: [
          {
            id: 'basic',
            name: { zh: '基础版', en: 'Basic' },
            description: { zh: '', en: '' },
            priceCents: 10,
            periodDays: 30,
            highlight: false,
            purchasable: true,
            tier: 'standard',
            limits: { requests: 10_000, tokens: 2_000_000, rpm: 30, keys: 5, mediaQuotaPct: 100 },
            features: { zh: ['a'], en: ['b'] },
          },
        ],
      },
    });
    const plans = await listPlanCards();
    expect(last().url).toBe('/api/billing/plans');
    expect(last().init?.method).toBe('GET');
    expect(last().init?.credentials).toBe('same-origin');
    expect(last().init?.cache).toBe('no-store');
    expect(plans).toHaveLength(1);
    expect(plans[0]?.priceCents).toBe(10);
    expect(plans[0]?.limits.mediaQuotaPct).toBe(100);
  });
});

describe('the member subscription', () => {
  it('reads /api/me/subscription and keeps cents and epoch milliseconds as numbers', async () => {
    respondWith({ data: mySubscription() });
    const data = await getMySubscription();
    expect(last().url).toBe('/api/me/subscription');
    expect(data.plan.priceCents).toBe(20);
    expect(data.subscription.periodEnd).toBe(NOW + 21 * 86_400_000);
    expect(data.usage.requests).toBe(7420);
    expect(data.actions.canUpgradeTo).toEqual(['enterprise']);
    expect(data.pendingOrder).toBeNull();
  });

  it('degrades a sparse answer instead of throwing, and drops unknown plan ids', async () => {
    respondWith({ data: { plan: { id: 'mystery' }, actions: { canUpgradeTo: ['enterprise', 'x'] } } });
    const data = await getMySubscription();
    expect(data.plan.id).toBe('free');
    expect(data.actions.canUpgradeTo).toEqual(['enterprise']);
    expect(data.limits.mediaQuotaPct).toBe(100);
    expect(data.exempt).toBe(false);
  });

  it('builds the quote query from the plan and the number of periods', async () => {
    expect(buildQuoteQuery('advanced', 3)).toBe('?plan=advanced&periods=3');
    respondWith({
      data: {
        planId: 'advanced',
        periods: 1,
        action: 'upgrade',
        listCents: 50,
        creditCents: 13,
        payableCents: 37,
        newPeriodEnd: NOW,
      },
    });
    const quote = await getSubscriptionQuote('enterprise', 1);
    expect(last().url).toBe('/api/me/subscription/quote?plan=enterprise&periods=1');
    expect(quote).toMatchObject({ action: 'upgrade', creditCents: 13, payableCents: 37 });
  });

  it('cancels with POST and the confirmation flag the server requires', async () => {
    respondWith({ data: { subscription: { status: 'free', periodEnd: null } } });
    const state = await cancelMySubscription();
    expect(last().url).toBe('/api/me/subscription/cancel');
    expect(last().init?.method).toBe('POST');
    expect(bodyOf(last())).toEqual({ confirm: true });
    expect(state.status).toBe('free');
  });
});

describe('the member orders', () => {
  it('builds the list query: nothing unset reaches the URL, the limit is capped at 50', () => {
    expect(buildMyOrdersQuery()).toBe('');
    expect(buildMyOrdersQuery({ status: 'pending', limit: 20, cursor: 'abc' })).toBe(
      '?status=pending&limit=20&cursor=abc',
    );
    expect(buildMyOrdersQuery({ limit: 500 })).toBe('?limit=50');
    expect(buildMyOrdersQuery({ limit: 0, cursor: null })).toBe('');
  });

  it('lists with the cursor the server returned', async () => {
    respondWith({ data: [orderView()], nextCursor: 'next-1' });
    const page = await listMyOrders({ limit: 20 });
    expect(last().url).toBe('/api/me/orders?limit=20');
    expect(page.orders).toHaveLength(1);
    expect(page.nextCursor).toBe('next-1');
  });

  it('creates an order with the planId, periods, payType and device in the JSON body', async () => {
    respondWith({ data: { order: orderView(), pay: { kind: 'mock' } } }, 201);
    const created = await createMyOrder({
      planId: 'advanced',
      periods: 1,
      payType: 'alipay',
      device: 'pc',
    });
    expect(last().url).toBe('/api/me/orders');
    expect(last().init?.method).toBe('POST');
    expect(bodyOf(last())).toEqual({
      planId: 'advanced',
      periods: 1,
      payType: 'alipay',
      device: 'pc',
    });
    expect(created.pay).toEqual({ kind: 'mock' });
    expect(created.order.amountCents).toBe(20);
  });

  it('reads a QR instruction with its three links', async () => {
    respondWith({
      data: {
        order: orderView({ provider: 'zpay', payType: 'alipay' }),
        pay: { kind: 'qr', imgUrl: 'https://pay.example/qr.png', payUrl: 'https://pay.example/p' },
      },
    });
    const detail = await getMyOrder('order 1/2');
    expect(last().url).toBe('/api/me/orders/order%201%2F2');
    expect(detail.pay).toEqual({
      kind: 'qr',
      qrCodeUrl: null,
      imgUrl: 'https://pay.example/qr.png',
      payUrl: 'https://pay.example/p',
    });
  });

  it('cancels with DELETE and returns the order', async () => {
    respondWith({ data: { order: orderView({ status: 'cancelled' }) } });
    const order = await cancelMyOrder('order-1');
    expect(last().url).toBe('/api/me/orders/order-1');
    expect(last().init?.method).toBe('DELETE');
    expect(order.status).toBe('cancelled');
  });

  it('finishes a simulated order with the outcome in the body', async () => {
    respondWith({
      data: {
        order: orderView({ status: 'paid' }),
        subscription: { status: 'active', periodEnd: NOW, daysLeft: 30 },
      },
    });
    const result = await mockPayOrder('order-1', 'success');
    expect(last().url).toBe('/api/me/orders/order-1/mock-pay');
    expect(last().init?.method).toBe('POST');
    expect(bodyOf(last())).toEqual({ outcome: 'success' });
    expect(result.order.status).toBe('paid');
    expect(result.subscription?.status).toBe('active');
  });

  it('refuses an order without an id as a protocol fault', async () => {
    respondWith({ data: { order: { status: 'pending' }, pay: { kind: 'mock' } } });
    await expect(createMyOrder({ planId: 'basic', periods: 1 })).rejects.toMatchObject({
      kind: 'protocol',
    });
  });
});

describe('failure handling', () => {
  it('carries the stable error code of the envelope on the ApiError', async () => {
    respondWith(
      { error: { message: 'cannot downgrade', code: 'downgrade_not_allowed' } },
      409,
    );
    const failure = await getSubscriptionQuote('basic', 1).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 409, code: 'downgrade_not_allowed' });
  });

  it('tells the shell the session expired on a 401 from a member or administrator call', async () => {
    const listener = vi.fn();
    subscribeSessionExpired(listener);
    respondWith({ error: { message: 'unauthorized' } }, 401);
    await expect(getMySubscription()).rejects.toMatchObject({ status: 401 });
    await expect(getBillingOverview()).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('the administrator client', () => {
  it('builds list queries that omit every unset or empty filter', () => {
    expect(buildAdminSubscriptionsQuery({})).toBe('?limit=25');
    expect(
      buildAdminSubscriptionsQuery({ plan: 'advanced', status: 'expiring', q: ' ali ', limit: 500 }),
    ).toBe('?plan=advanced&status=expiring&q=ali&limit=100');
    expect(buildAdminSubscriptionsQuery({ plan: '', status: '', q: '   ', cursor: null })).toBe(
      '?limit=25',
    );
    expect(
      buildAdminOrdersQuery({
        status: 'paid',
        provider: 'zpay',
        needsAttention: true,
        from: 1,
        to: 2,
        cursor: 'c',
      }),
    ).toBe('?status=paid&provider=zpay&from=1&to=2&needsAttention=1&limit=25&cursor=c');
    expect(buildAdminOrdersQuery({ needsAttention: false })).toBe('?limit=25');
    expect(buildAdminEventsQuery({ kind: 'order_paid', userId: 'u1' })).toBe(
      '?kind=order_paid&userId=u1&limit=25',
    );
  });

  it('reads the configuration without ever seeing the key, only whether one is stored', async () => {
    respondWith({
      data: {
        paymentMode: 'mock',
        enforcement: 'on',
        siteUrl: 'https://router.example.com',
        orderTtlMinutes: 30,
        zpay: {
          apiUrl: 'https://zpayz.cn',
          pid: '2025',
          keyConfigured: true,
          keyHint: '••••ab12',
          channels: ['alipay'],
          verifyWithQuery: true,
          key: 'SHOULD-NEVER-BE-READ',
        },
        notifyUrl: 'https://router.example.com/api/billing/zpay/notify',
        readiness: { zpayReady: false, missing: ['siteUrl'] },
        updatedAt: NOW,
      },
    });
    const config = await getBillingConfig();
    expect(last().url).toBe('/api/admin/billing/config');
    expect(config.zpay.keyConfigured).toBe(true);
    expect(config.zpay.keyHint).toBe('••••ab12');
    expect(JSON.stringify(config)).not.toContain('SHOULD-NEVER-BE-READ');
    expect(config.readiness.missing).toEqual(['siteUrl']);
  });

  it('sends the configuration patch as JSON, secret included only when typed', async () => {
    respondWith({ data: { paymentMode: 'zpay', zpay: { channels: ['alipay', 'wxpay'] } } });
    await updateBillingConfig({ paymentMode: 'zpay', confirm: 'ZPAY', zpay: { key: 'secret-1' } });
    expect(last().url).toBe('/api/admin/billing/config');
    expect(last().init?.method).toBe('PATCH');
    expect(bodyOf(last())).toEqual({
      paymentMode: 'zpay',
      confirm: 'ZPAY',
      zpay: { key: 'secret-1' },
    });
  });

  it('tests the connection and classifies the answer', async () => {
    respondWith({ data: { result: 'bad_credentials', httpStatus: 200, message: 'pid' } });
    const test = await testBillingConnection();
    expect(last().url).toBe('/api/admin/billing/config/test');
    expect(last().init?.method).toBe('POST');
    expect(test).toEqual({ result: 'bad_credentials', httpStatus: 200, message: 'pid' });
  });

  it('lists and patches plans by id, with cents as integers', async () => {
    respondWith({
      data: [
        {
          id: 'basic',
          nameZh: '基础版',
          nameEn: 'Basic',
          descriptionZh: '',
          descriptionEn: '',
          priceCents: 10,
          periodDays: 30,
          tier: 'standard',
          monthlyRequestLimit: 10_000,
          monthlyTokenLimit: 2_000_000,
          rpmLimit: 30,
          maxActiveKeys: 5,
          mediaQuotaPct: 100,
          highlight: false,
          enabled: true,
          sortOrder: 1,
          activeSubscribers: 4,
        },
      ],
    });
    const plans = await listAdminPlans();
    expect(last().url).toBe('/api/admin/billing/plans');
    expect(plans[0]?.activeSubscribers).toBe(4);
    respondWith({ data: { ...plans[0], priceCents: 15 } });
    const saved = await updateAdminPlan('basic', { priceCents: 15 });
    expect(last().url).toBe('/api/admin/billing/plans/basic');
    expect(last().init?.method).toBe('PATCH');
    expect(bodyOf(last())).toEqual({ priceCents: 15 });
    expect(saved.priceCents).toBe(15);
  });

  it('lists subscriptions, grants, edits and revokes with the documented verbs', async () => {
    const row = {
      userId: 'u1',
      username: 'alice',
      role: 'member',
      planId: 'basic',
      status: 'active',
      source: 'admin',
      periodEnd: null,
      usage: { requests: 3, tokens: 4 },
      limits: { requests: 10, tokens: 20, rpm: 1, keys: 2, mediaQuotaPct: 100 },
    };
    respondWith({ data: [row], nextCursor: 'n1' });
    const page = await listAdminSubscriptions({ plan: 'basic', q: 'ali' });
    expect(last().url).toBe('/api/admin/billing/subscriptions?plan=basic&q=ali&limit=25');
    expect(page.rows[0]?.username).toBe('alice');
    expect(page.nextCursor).toBe('n1');

    respondWith({ data: row }, 201);
    await grantSubscription({ userId: 'u1', planId: 'basic', periodEnd: null });
    expect(last().init?.method).toBe('POST');
    expect(bodyOf(last())).toEqual({ userId: 'u1', planId: 'basic', periodEnd: null });

    respondWith({ data: row });
    await updateAdminSubscription('u 1', { extendDays: 30, resolveOrderId: 'o1' });
    expect(last().url).toBe('/api/admin/billing/subscriptions/u%201');
    expect(last().init?.method).toBe('PATCH');
    expect(bodyOf(last())).toEqual({ extendDays: 30, resolveOrderId: 'o1' });

    respondWith({ data: { subscription: { status: 'free' } } });
    await revokeAdminSubscription('u1');
    expect(last().url).toBe('/api/admin/billing/subscriptions/u1');
    expect(last().init?.method).toBe('DELETE');

    respondWith({ data: { subscription: row, orders: [orderView()], events: [], usage: {}, limits: {} } });
    const detail = await getAdminSubscription('u1');
    expect(detail.orders).toHaveLength(1);
  });

  it('re-queries and refunds an order on the order routes', async () => {
    const order = { ...orderView({ provider: 'zpay' }), username: 'alice', needsAttention: true };
    respondWith({ data: { order, changed: true } });
    const requery = await requeryAdminOrder('order-1');
    expect(last().url).toBe('/api/admin/billing/orders/order-1/requery');
    expect(last().init?.method).toBe('POST');
    expect(requery.changed).toBe(true);
    expect(requery.order.needsAttention).toBe(true);

    respondWith({ data: { order: { ...order, status: 'refunded' } } });
    const refunded = await markAdminOrderRefunded('order-1', { revokeSubscription: true });
    expect(last().url).toBe('/api/admin/billing/orders/order-1/mark-refunded');
    expect(bodyOf(last())).toEqual({ revokeSubscription: true });
    expect(refunded.status).toBe('refunded');

    respondWith({ data: [order], nextCursor: null });
    const orders = await listAdminOrders({ needsAttention: true });
    expect(last().url).toBe('/api/admin/billing/orders?needsAttention=1&limit=25');
    expect(orders.rows[0]?.username).toBe('alice');
  });

  it('reads the overview and the event timeline', async () => {
    respondWith({
      data: {
        subscribersByPlan: { basic: 2, advanced: 1 },
        expiringIn7d: 1,
        pendingOrders: 0,
        revenue30d: { realCents: 100, mockCents: 250, paidOrders: 3 },
        mockModeOn: true,
        usersWithoutSubscription: 5,
        ordersNeedingAttention: 1,
      },
    });
    const overview = await getBillingOverview();
    expect(last().url).toBe('/api/admin/billing/overview');
    expect(overview.subscribersByPlan).toEqual({ free: 0, basic: 2, advanced: 1, enterprise: 0 });
    expect(overview.revenue30d.realCents).toBe(100);
    expect(overview.revenue30d.mockCents).toBe(250);
    expect(overview.mockModeOn).toBe(true);

    respondWith({
      data: [{ id: 'e1', kind: 'order_paid', actor: 'zpay', createdAt: NOW, detail: null }],
      nextCursor: null,
    });
    const events = await listBillingEvents({ kind: 'order_paid' });
    expect(last().url).toBe('/api/admin/billing/events?kind=order_paid&limit=25');
    expect(events.rows[0]?.actor).toBe('zpay');
  });
});
