import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as notifyRoute from '@/app/api/billing/zpay/notify/route';
import { createOrder } from '@/lib/billing/create-order';
import { updateBillingConfig } from '@/lib/billing/config';
import { getOrder } from '@/lib/billing/orders';
import {
  handleZPayNotify,
  defaultNotifyDeps,
  type NotifyDeps,
} from '@/lib/billing/providers/notify';
import { getSubscription } from '@/lib/billing/subscriptions';
import { execute, queryOne } from '@/lib/db';
import {
  enableZPay,
  member,
  setupBilling,
  signedNotify,
  stubGateway,
  ZPAY_KEY,
  type GatewayStub,
} from './fixtures';

let adminId = '';
let gateway: GatewayStub;
beforeEach(() => {
  adminId = setupBilling().adminId;
  gateway = stubGateway();
  enableZPay(adminId);
});
afterEach(() => vi.unstubAllGlobals());

async function openOrder(planId = 'basic') {
  const user = member();
  const { order } = await createOrder({
    user,
    planId,
    periods: 1,
    payType: 'alipay',
    clientIp: '1.1.1.1',
  });
  return { user, order };
}

/** The gateway agrees the order is paid (the default "verify with query" step). */
function gatewayPaid(order: { outTradeNo: string; amountCents: number }): void {
  gateway.paid.set(order.outTradeNo, { status: 1, money: (order.amountCents / 100).toFixed(2) });
}

describe('ZPay notify: the ten steps', () => {
  it('settles a correctly signed, matching, gateway-confirmed notification', async () => {
    const { user, order } = await openOrder();
    gatewayPaid(order);
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
    expect(getOrder(order.id)).toMatchObject({ status: 'paid', tradeNo: 'ZT0001' });
    expect(getOrder(order.id)?.notifiedAt).not.toBeNull();
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('a bad signature answers fail with zero database access (B-5)', async () => {
    const { order } = await openOrder();
    const deps = defaultNotifyDeps();
    const findOrder = vi.fn(deps.findOrder);
    const settle = vi.fn(deps.settle);
    const guarded: NotifyDeps = { ...deps, findOrder, settle };
    const forged = { ...signedNotify(order), sign: '0'.repeat(32) };
    expect(await handleZPayNotify(forged, guarded)).toEqual({ body: 'fail' });
    expect(await handleZPayNotify(signedNotify(order, {}, 'wrong-key'), guarded)).toEqual({
      body: 'fail',
    });
    expect(findOrder).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it('still settles after the administrator switched back to mock (RV-2)', async () => {
    const { user, order } = await openOrder();
    gatewayPaid(order);
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('answers fail when the ZPay credentials are incomplete', async () => {
    const { order } = await openOrder();
    const params = signedNotify(order);
    execute("DELETE FROM settings WHERE key = 'billing.zpay.pid'");
    expect(await handleZPayNotify(params)).toEqual({ body: 'fail' });
  });

  it('rejects a foreign pid', async () => {
    const { order } = await openOrder();
    gatewayPaid(order);
    expect(await handleZPayNotify(signedNotify(order, { pid: '9999' }))).toEqual({ body: 'fail' });
  });

  it('acknowledges but ignores a non-success trade status', async () => {
    const { order } = await openOrder();
    expect(await handleZPayNotify(signedNotify(order, { trade_status: 'WAIT_BUYER_PAY' }))).toEqual(
      { body: 'success' },
    );
    expect(getOrder(order.id)?.status).toBe('pending');
  });

  it('fails for an unknown order number', async () => {
    expect(await handleZPayNotify(signedNotify({ outTradeNo: 'AR0000', amountCents: 10 }))).toEqual(
      { body: 'fail' },
    );
  });

  it('fails for a mock order', async () => {
    const user = member('mock-user');
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    const { order } = await createOrder({ user, planId: 'basic', periods: 1, clientIp: '1.1.1.1' });
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'fail' });
  });

  it('rejects a tampered amount, records it, and accepts 0.1 as 0.10 (B-6)', async () => {
    const { order } = await openOrder();
    gatewayPaid(order);
    expect(await handleZPayNotify(signedNotify(order, { money: '0.11' }))).toEqual({
      body: 'fail',
    });
    expect(await handleZPayNotify(signedNotify(order, { money: '0.101' }))).toEqual({
      body: 'fail',
    });
    expect(
      queryOne("SELECT id FROM subscription_events WHERE kind = 'amount_mismatch'"),
    ).toBeTruthy();
    expect(getOrder(order.id)?.status).toBe('pending');
    expect(await handleZPayNotify(signedNotify(order, { money: '0.1' }))).toEqual({
      body: 'success',
    });
  });

  it('fails when the gateway does not confirm the payment, or cannot be reached', async () => {
    const { order } = await openOrder();
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'fail' });
    gatewayPaid(order);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '9.99' });
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'fail' });
    gateway.down = true;
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'fail' });
    expect(getOrder(order.id)?.status).toBe('pending');
  });

  it('skips the confirming query when verify_query is off', async () => {
    const { order } = await openOrder();
    updateBillingConfig({ zpay: { verifyWithQuery: false } }, adminId);
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
  });

  it('understands a string "1" status from the query API', async () => {
    const { order } = await openOrder();
    gateway.paid.set(order.outTradeNo, {
      status: '1',
      money: (order.amountCents / 100).toFixed(2),
    });
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
  });

  it('is idempotent: a repeated notification does not fulfil twice', async () => {
    const { order } = await openOrder();
    gatewayPaid(order);
    for (let i = 0; i < 5; i += 1)
      expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
    expect(
      queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM subscription_events WHERE kind = 'activated'",
      )?.n,
    ).toBe(1);
  });

  it('a late payment for an expired or cancelled order still settles (R2)', async () => {
    const { user, order } = await openOrder();
    gatewayPaid(order);
    execute("UPDATE payment_orders SET status = 'expired' WHERE id = ?", [order.id]);
    expect(await handleZPayNotify(signedNotify(order))).toEqual({ body: 'success' });
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('refuses oversized parameter sets', async () => {
    const { order } = await openOrder();
    const many = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`p${i}`, '1']));
    expect(await handleZPayNotify({ ...signedNotify(order), ...many })).toEqual({ body: 'fail' });
    expect(await handleZPayNotify({ ...signedNotify(order), name: 'x'.repeat(513) })).toEqual({
      body: 'fail',
    });
  });
});

describe('ZPay notify route', () => {
  it('answers text/plain, exports only GET, and never throws', async () => {
    const { order } = await openOrder();
    gatewayPaid(order);
    const query = new URLSearchParams(signedNotify(order)).toString();
    const response = await notifyRoute.GET(
      new Request(`http://localhost/api/billing/zpay/notify?${query}`),
    );
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe('success');
    const bad = await notifyRoute.GET(new Request('http://localhost/api/billing/zpay/notify'));
    expect(await bad.text()).toBe('fail');
    expect(
      Object.keys(notifyRoute).filter((name) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(name)),
    ).toEqual([]);
  });

  it('works without any session cookie and leaks no key', async () => {
    const { order } = await openOrder();
    const response = await notifyRoute.GET(
      new Request(
        `http://localhost/api/billing/zpay/notify?${new URLSearchParams(signedNotify(order))}`,
      ),
    );
    expect(await response.text()).not.toContain(ZPAY_KEY);
  });
});
