import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { cancelOrder, findPendingOrder, getOrder, listOrders } from '@/lib/billing/orders';
import { completeMockOrder } from '@/lib/billing/mock-pay';
import { settleOrder } from '@/lib/billing/settle';
import { getSubscription, applySubscriptionChange } from '@/lib/billing/subscriptions';
import { updateSubscription } from '@/lib/billing/subscription-admin';
import { DAY_MS } from '@/lib/billing/pricing';
import { execute, queryAll, queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { enableZPay, member, setupBilling, stubGateway, buyMock } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});
afterEach(() => vi.unstubAllGlobals());

const make = (user: ReturnType<typeof member>, planId: string, periods = 1, now = Date.now()) =>
  createOrder({ user, planId, periods, clientIp: '127.0.0.1' }, now);

describe('createOrder (mock mode)', () => {
  it('creates a pending mock order with the quoted amount and a snapshot', async () => {
    const user = member();
    const { order, pay } = await make(user, 'advanced');
    expect(pay).toEqual({ kind: 'mock' });
    expect(order).toMatchObject({
      status: 'pending',
      provider: 'mock',
      payType: 'mock',
      action: 'new',
      amountCents: 20,
      listCents: 20,
      creditCents: 0,
    });
    expect(order.outTradeNo).toMatch(/^AR\d{14}[A-Z2-7]{8}$/);
    expect(order.snapshot).toMatchObject({
      planId: 'advanced',
      unitPriceCents: 20,
      periodDays: 30,
    });
  });

  it('keeps one pending order per user and cancels the old one (B-11)', async () => {
    const user = member();
    const first = (await make(user, 'basic')).order;
    const second = (await make(user, 'advanced')).order;
    expect(getOrder(first.id)?.status).toBe('cancelled');
    expect(findPendingOrder(user.id)?.id).toBe(second.id);
    expect(queryAll("SELECT id FROM payment_orders WHERE status = 'pending'")).toHaveLength(1);
  });

  it('limits mock-mode creation to 30 orders per hour', async () => {
    const user = member();
    for (let i = 0; i < 30; i += 1) await make(user, 'basic');
    await expect(make(user, 'basic')).rejects.toMatchObject({
      code: 'order_rate_limited',
      status: 429,
    });
  });

  it('rejects administrators, bad plans, bad periods, the free plan and disabled plans', async () => {
    const user = member();
    const admin = { id: adminId, username: 'admin', role: 'admin' };
    await expect(make(admin, 'basic')).rejects.toMatchObject({ code: 'admin_not_billable' });
    await expect(make(user, 'platinum')).rejects.toMatchObject({ code: 'invalid_plan' });
    await expect(make(user, 'basic', 13)).rejects.toMatchObject({ code: 'invalid_periods' });
    await expect(make(user, 'free')).rejects.toMatchObject({ code: 'plan_not_purchasable' });
    execute("UPDATE billing_plans SET enabled = 0 WHERE id = 'basic'");
    await expect(make(user, 'basic')).rejects.toMatchObject({ code: 'plan_not_purchasable' });
  });

  it('does not create an order when validation fails', async () => {
    await expect(make(member(), 'basic', 0)).rejects.toThrow();
    expect(queryAll('SELECT id FROM payment_orders')).toHaveLength(0);
  });
});

describe('settleOrder', () => {
  it('activates a new subscription and projects users.tier in one go (B-1)', async () => {
    const user = member();
    const { order } = await make(user, 'advanced');
    const result = settleOrder(order.id, { source: 'mock', actor: 'user' });
    expect(result).toMatchObject({ already: false, fulfilment: 'activated' });
    const sub = getSubscription(user.id)!;
    expect(sub).toMatchObject({
      planId: 'advanced',
      source: 'purchase',
      pricePaidCents: 20,
      lastOrderId: order.id,
    });
    expect(getUserById(user.id)?.tier).toBe('premium');
    expect(getOrder(order.id)).toMatchObject({ status: 'paid' });
    expect(getOrder(order.id)?.fulfilledAt).not.toBeNull();
  });

  it('is idempotent: 50 settlements fulfil exactly once (B-2)', async () => {
    const user = member();
    const { order } = await make(user, 'basic');
    const results = Array.from({ length: 50 }, () =>
      settleOrder(order.id, { source: 'mock', actor: 'u' }),
    );
    expect(results.filter((r) => !r.already)).toHaveLength(1);
    expect(
      queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM subscription_events WHERE kind = 'activated'",
      )?.n,
    ).toBe(1);
    expect(getSubscription(user.id)?.periodEnd).toBeLessThanOrEqual(
      Date.now() + 30 * DAY_MS + 5_000,
    );
  });

  it('rolls the whole settlement back when fulfilment hits an infrastructure error (B-1)', async () => {
    const user = member();
    const { order } = await make(user, 'basic');
    execute('DROP TABLE subscription_events');
    expect(() => settleOrder(order.id, { source: 'mock', actor: 'u' })).toThrow();
    execute(
      `CREATE TABLE subscription_events (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT NOT NULL,
        from_plan TEXT, to_plan TEXT, period_end INTEGER, order_id TEXT, actor TEXT NOT NULL,
        detail TEXT, created_at INTEGER NOT NULL)`,
    );
    expect(getOrder(order.id)?.status).toBe('pending');
    expect(getSubscription(user.id)).toBeNull();
    expect(getUserById(user.id)?.tier).toBe('basic');
  });

  it('renews by extending the period without moving its start', async () => {
    const user = member();
    await buyMock(user, 'basic');
    const before = getSubscription(user.id)!;
    await buyMock(user, 'basic', 2);
    const after = getSubscription(user.id)!;
    expect(after.periodStart).toBe(before.periodStart);
    expect(after.periodEnd).toBe((before.periodEnd as number) + 60 * DAY_MS);
    expect(after.pricePaidCents).toBe(30);
  });

  it('upgrades with credit, starts a new period and resets the window', async () => {
    const user = member();
    const t0 = Date.UTC(2026, 10, 1);
    await buyMock(user, 'advanced', 1, t0);
    const later = t0 + 10 * DAY_MS;
    const { order } = await make(user, 'enterprise', 1, later);
    expect(order).toMatchObject({ action: 'upgrade', creditCents: 13, amountCents: 37 });
    settleOrder(order.id, { source: 'mock', actor: 'u' }, later);
    expect(getSubscription(user.id)).toMatchObject({
      planId: 'enterprise',
      periodStart: later,
      pricePaidCents: 50,
    });
    await expect(make(user, 'basic', 1, later)).rejects.toMatchObject({
      code: 'downgrade_not_allowed',
    });
  });
});

describe('fulfilment drift (RV-3): never throws, never downgrades', () => {
  it('a late order for the same plan renews instead of activating twice', async () => {
    const user = member();
    stubGateway();
    enableZPay(adminId);
    const input = { user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' };
    const a = (await createOrder(input)).order;
    const b = (await createOrder(input)).order; // supersedes a
    settleOrder(b.id, { source: 'notify', actor: 'zpay' });
    const result = settleOrder(a.id, { source: 'notify', actor: 'zpay' });
    expect(result.fulfilment).toBe('renewed');
    expect(getOrder(a.id)?.status).toBe('paid');
  });

  it('a late lower-tier order is paid but skipped and flagged for manual handling', async () => {
    const user = member();
    stubGateway();
    enableZPay(adminId);
    const low = (await make(user, 'basic')).order;
    execute("UPDATE payment_orders SET status = 'cancelled' WHERE id = ?", [low.id]);
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'enterprise',
        source: 'purchase',
        periodStart: Date.now(),
        periodEnd: Date.now() + 9e9,
        pricePaidCents: 50,
      },
      event: 'activated',
      actor: 'x',
    });
    const result = settleOrder(low.id, { source: 'notify', actor: 'zpay' });
    expect(result).toMatchObject({ already: false, fulfilment: 'skipped' });
    const paid = getOrder(low.id)!;
    expect(paid.status).toBe('paid');
    expect(paid.fulfilledAt).toBeNull();
    expect(getSubscription(user.id)?.planId).toBe('enterprise');
    expect(listOrders({ needsAttention: true }).orders.map((o) => o.id)).toEqual([low.id]);
    expect(
      queryOne("SELECT id FROM subscription_events WHERE kind = 'fulfillment_skipped'"),
    ).toBeTruthy();
    // an administrator can resolve it through the subscription PATCH (no new route)
    updateSubscription(user.id, { resolveOrderId: low.id }, adminId);
    expect(getOrder(low.id)?.fulfilledAt).not.toBeNull();
    expect(() => updateSubscription(user.id, { resolveOrderId: low.id }, adminId)).toThrow(
      expect.objectContaining({ code: 'order_not_pending_attention' }),
    );
  });

  it('a permanent grant is never overwritten by a late payment', async () => {
    const user = member();
    stubGateway();
    enableZPay(adminId);
    const order = (
      await createOrder({
        user,
        planId: 'enterprise',
        periods: 1,
        payType: 'alipay',
        clientIp: '1.1.1.1',
      })
    ).order;
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'basic',
        source: 'admin',
        periodStart: Date.now(),
        periodEnd: null,
        pricePaidCents: 0,
      },
      event: 'admin_grant',
      actor: 'x',
    });
    expect(settleOrder(order.id, { source: 'notify', actor: 'zpay' }).fulfilment).toBe('skipped');
    expect(getSubscription(user.id)).toMatchObject({ planId: 'basic', periodEnd: null });
  });

  it('a higher-tier order that was not quoted as an upgrade upgrades without credit and records drift', async () => {
    const user = member();
    stubGateway();
    enableZPay(adminId);
    const order = (
      await createOrder({
        user,
        planId: 'enterprise',
        periods: 1,
        payType: 'alipay',
        clientIp: '1.1.1.1',
      })
    ).order;
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'basic',
        source: 'purchase',
        periodStart: Date.now(),
        periodEnd: Date.now() + 9e9,
        pricePaidCents: 10,
      },
      event: 'activated',
      actor: 'x',
    });
    expect(settleOrder(order.id, { source: 'notify', actor: 'zpay' }).fulfilment).toBe('upgraded');
    expect(
      queryOne("SELECT id FROM subscription_events WHERE kind = 'fulfillment_drift'"),
    ).toBeTruthy();
    expect(getSubscription(user.id)?.planId).toBe('enterprise');
  });

  it('a paid order for a deleted account is recorded and skipped without throwing', async () => {
    const user = member();
    const { order } = await make(user, 'basic');
    execute('DELETE FROM users WHERE id = ?', [user.id]);
    expect(settleOrder(order.id, { source: 'mock', actor: 'u' }).fulfilment).toBe('skipped');
  });
});

describe('order state machine', () => {
  it('a mock order cannot be paid after it was cancelled (no late money)', async () => {
    const { order } = await make(member(), 'basic');
    cancelOrder(order);
    expect(settleOrder(order.id, { source: 'mock', actor: 'u' }).already).toBe(true);
    expect(getOrder(order.id)?.status).toBe('cancelled');
  });

  it('a zpay order that expired is still paid when the money shows up (R2)', async () => {
    stubGateway();
    enableZPay(adminId);
    const user = member();
    const { order } = await createOrder({
      user,
      planId: 'basic',
      periods: 1,
      payType: 'alipay',
      clientIp: '1.1.1.1',
    });
    execute("UPDATE payment_orders SET status = 'expired' WHERE id = ?", [order.id]);
    expect(settleOrder(order.id, { source: 'notify', actor: 'zpay' }).already).toBe(false);
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('only a pending order can be cancelled', async () => {
    const user = member();
    const { order } = await make(user, 'basic');
    settleOrder(order.id, { source: 'mock', actor: 'u' });
    expect(() => cancelOrder(getOrder(order.id)!)).toThrow(
      expect.objectContaining({ code: 'order_not_cancellable' }),
    );
  });

  it('mock-pay only completes pending mock orders while mock mode is on (B-3)', async () => {
    const user = member();
    const { order } = await make(user, 'basic');
    expect(completeMockOrder(order, 'fail').status).toBe('failed');
    expect(() => completeMockOrder(getOrder(order.id)!, 'success')).toThrow(
      expect.objectContaining({ code: 'order_not_pending' }),
    );
    const second = (await make(user, 'basic')).order;
    stubGateway();
    enableZPay(adminId);
    expect(() => completeMockOrder(second, 'success')).toThrow(
      expect.objectContaining({ code: 'mock_mode_off' }),
    );
    const real = (
      await createOrder({
        user,
        planId: 'basic',
        periods: 1,
        payType: 'alipay',
        clientIp: '1.1.1.1',
      })
    ).order;
    expect(() => completeMockOrder(real, 'success')).toThrow(
      expect.objectContaining({ code: 'not_a_mock_order' }),
    );
  });
});

describe('createOrder (zpay mode, RV-5 and R1)', () => {
  it('returns payment instructions and sends a form-encoded request without return_url', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const { order, pay } = await createOrder({
      user: member(),
      planId: 'basic',
      periods: 1,
      payType: 'wxpay',
      clientIp: '8.8.8.8',
    });
    expect(pay).toMatchObject({ kind: 'qr', imgUrl: 'https://pay.test/i.png' });
    const call = gateway.calls.find((c) => c.url.includes('mapi.php'))!;
    const form = new URLSearchParams(call.body);
    expect(form.get('type')).toBe('wxpay');
    expect(form.get('money')).toBe('0.10');
    expect(form.get('clientip')).toBe('8.8.8.8');
    expect(form.get('out_trade_no')).toBe(order.outTradeNo);
    expect(form.has('return_url')).toBe(false);
    expect(form.get('notify_url')).toBe('https://router.example.com/api/billing/zpay/notify');
  });

  it('answers 502 and opens no subscription when the gateway is down (R1)', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    gateway.down = true;
    const user = member();
    await expect(
      createOrder({ user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' }),
    ).rejects.toMatchObject({ code: 'payment_gateway_unavailable', status: 502 });
    expect(getSubscription(user.id)).toBeNull();
    expect(queryOne<{ status: string }>('SELECT status FROM payment_orders')?.status).toBe(
      'failed',
    );
  });

  it('a refused gateway order is failed with a scrubbed reason', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    gateway.failCreate = true;
    await expect(
      createOrder({
        user: member(),
        planId: 'basic',
        periods: 1,
        payType: 'alipay',
        clientIp: '1.1.1.1',
      }),
    ).rejects.toMatchObject({ code: 'payment_gateway_unavailable' });
    expect(
      queryOne<{ failure_reason: string }>('SELECT failure_reason FROM payment_orders')
        ?.failure_reason,
    ).toContain('merchant disabled');
  });

  it('rejects a channel the administrator did not enable', async () => {
    stubGateway();
    enableZPay(adminId);
    await expect(
      createOrder({
        user: member(),
        planId: 'basic',
        periods: 1,
        payType: 'paypal',
        clientIp: '1.1.1.1',
      }),
    ).rejects.toMatchObject({ code: 'invalid_pay_type' });
  });

  it('the first of two concurrent orders loses with order_superseded (RV-5)', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const user = member();
    const input = { user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' };
    const results = await Promise.allSettled([
      createOrder(input),
      createOrder({ ...input, planId: 'advanced' }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect((results[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'order_superseded',
      status: 409,
    });
    expect(gateway.calls.filter((c) => c.url.includes('mapi.php'))).toHaveLength(2);
    expect(queryAll("SELECT id FROM payment_orders WHERE status = 'pending'")).toHaveLength(1);
  });
});
