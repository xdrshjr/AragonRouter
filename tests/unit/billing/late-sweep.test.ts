import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { updateBillingConfig } from '@/lib/billing/config';
import {
  LATE_SWEEP_WINDOW_MS,
  isLateSweepDue,
  lateSweepIntervalMs,
} from '@/lib/billing/late-sweep';
import { runBillingBeat } from '@/lib/billing/maintenance';
import { getOrder } from '@/lib/billing/orders';
import { getSubscription } from '@/lib/billing/subscriptions';
import type { PaymentOrder } from '@/lib/billing/types';
import { execute, queryAll } from '@/lib/db';
import { enableZPay, member, setupBilling, stubGateway, type GatewayStub } from './fixtures';

const MIN = 60_000;
let adminId = '';
let gateway: GatewayStub;
let t0 = 0;

beforeEach(() => {
  adminId = setupBilling().adminId;
  gateway = stubGateway();
  enableZPay(adminId);
  t0 = Date.now();
});
afterEach(() => vi.unstubAllGlobals());

async function zpayOrder(user: ReturnType<typeof member>, planId = 'basic') {
  const { order } = await createOrder(
    { user, planId, periods: 1, payType: 'alipay', clientIp: '1.1.1.1' },
    t0,
  );
  return order;
}

const queries = () => gateway.calls.filter((call) => call.url.includes('act=order')).length;
const mismatchEvents = (orderId: string) =>
  queryAll("SELECT id FROM subscription_events WHERE order_id = ? AND kind = 'amount_mismatch'", [
    orderId,
  ]);

describe('lateSweepIntervalMs', () => {
  it.each([
    [0, MIN],
    [10 * MIN - 1, MIN],
    [10 * MIN, 5 * MIN],
    [120 * MIN - 1, 5 * MIN],
    [120 * MIN, 30 * MIN],
    [23 * 60 * MIN, 30 * MIN],
  ])('closed %i ms ago -> every %i ms', (since, expected) => {
    expect(lateSweepIntervalMs(since)).toBe(expected);
  });
});

describe('isLateSweepDue', () => {
  const base = {
    provider: 'zpay',
    status: 'expired',
    createdAt: 0,
    updatedAt: 30 * MIN,
    lastQueriedAt: null,
  } as unknown as PaymentOrder;
  const now = 31 * MIN;

  it.each([
    ['never queried expired zpay order', {}, true],
    ['cancelled (superseded) order', { status: 'cancelled' }, true],
    ['mock order is never swept (B-14)', { provider: 'mock' }, false],
    ['failed order is never swept (B-14)', { status: 'failed' }, false],
    ['pending order belongs to the normal query path', { status: 'pending' }, false],
    ['paid order', { status: 'paid' }, false],
    ['outside the 24h window', { createdAt: now - LATE_SWEEP_WINDOW_MS }, false],
    ['queried 30s ago on the 60s rung', { lastQueriedAt: now - 30_000 }, false],
    ['queried 61s ago on the 60s rung', { lastQueriedAt: now - 61_000 }, true],
  ])('%s', (_name, patch, expected) => {
    expect(isLateSweepDue({ ...base, ...patch } as PaymentOrder, now)).toBe(expected);
  });
});

describe('late payment sweep', () => {
  it('fulfils an expired order that the gateway later reports paid', async () => {
    const user = member();
    const order = await zpayOrder(user);
    await runBillingBeat(t0 + 31 * MIN);
    expect(getOrder(order.id)?.status).toBe('expired');
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    const summary = await runBillingBeat(t0 + 32 * MIN);
    expect(summary.lateSettled).toBe(1);
    expect(getOrder(order.id)?.status).toBe('paid');
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('also rescues an order that a newer order cancelled', async () => {
    const user = member();
    const first = await zpayOrder(user);
    await zpayOrder(user, 'advanced');
    expect(getOrder(first.id)?.status).toBe('cancelled');
    gateway.paid.set(first.outTradeNo, { status: 1, money: '0.10' });
    await runBillingBeat(t0 + 2 * MIN);
    expect(getOrder(first.id)?.status).toBe('paid');
  });

  it('leaves everything untouched while the gateway is unreachable, then recovers (B-13)', async () => {
    const user = member();
    const order = await zpayOrder(user);
    await runBillingBeat(t0 + 31 * MIN);
    const eventsBefore = queryAll('SELECT id FROM subscription_events').length;
    gateway.down = true;
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    const summary = await runBillingBeat(t0 + 33 * MIN);
    expect(summary.lateSettled).toBe(0);
    expect(getOrder(order.id)?.status).toBe('expired');
    expect(getSubscription(user.id)).toBeNull();
    expect(queryAll('SELECT id FROM subscription_events')).toHaveLength(eventsBefore);
    gateway.down = false;
    expect((await runBillingBeat(t0 + 35 * MIN)).lateSettled).toBe(1);
    expect(getOrder(order.id)?.status).toBe('paid');
  });

  it('raises one amount_mismatch event per order, never fulfils, and stops asking (RW2-2)', async () => {
    const user = member();
    const order = await zpayOrder(user);
    await runBillingBeat(t0 + 31 * MIN);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.05' });
    for (const minute of [32, 34, 40, 50]) await runBillingBeat(t0 + minute * MIN);
    expect(getOrder(order.id)?.status).toBe('expired');
    expect(getSubscription(user.id)).toBeNull();
    expect(mismatchEvents(order.id)).toHaveLength(1);
    const asked = queries();
    await runBillingBeat(t0 + 120 * MIN);
    expect(queries()).toBe(asked);
  });

  it('never queries mock or failed orders (B-14)', async () => {
    const user = member();
    gateway.failCreate = true;
    await expect(zpayOrder(user)).rejects.toBeTruthy();
    const failed = queryAll<{ id: string }>(
      "SELECT id FROM payment_orders WHERE status = 'failed'",
    );
    expect(failed).toHaveLength(1);
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    const other = member('member-2');
    const { order: mock } = await createOrder(
      { user: other, planId: 'basic', periods: 1, clientIp: '1.1.1.1' },
      t0,
    );
    execute("UPDATE payment_orders SET status = 'expired' WHERE id = ?", [mock.id]);
    gateway.paid.set('anything', { status: 1, money: '0.10' });
    const before = queries();
    await runBillingBeat(t0 + 5 * MIN);
    expect(queries()).toBe(before);
    expect(getOrder(failed[0]!.id)?.status).toBe('failed');
  });

  it('does not query once the 24 hour window has passed', async () => {
    const user = member();
    const order = await zpayOrder(user);
    await runBillingBeat(t0 + 31 * MIN);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    const before = queries();
    await runBillingBeat(t0 + LATE_SWEEP_WINDOW_MS + MIN);
    expect(queries()).toBe(before);
    expect(getOrder(order.id)?.status).toBe('expired');
  });

  it('does not push back candidates the open breaker skipped (RW2-4)', async () => {
    const first = await zpayOrder(member('member-a'));
    const second = await zpayOrder(member('member-b'));
    await runBillingBeat(t0 + 31 * MIN);
    execute('UPDATE payment_orders SET last_queried_at = NULL');
    gateway.down = true;
    await runBillingBeat(t0 + 33 * MIN);
    const touched = [first, second]
      .map((order) => getOrder(order.id)?.lastQueriedAt)
      .filter((value) => value !== null);
    expect(touched).toHaveLength(1);
  });

  it('still sweeps when the mode is back to mock but credentials are complete (RW2-14)', async () => {
    const user = member();
    const order = await zpayOrder(user);
    await runBillingBeat(t0 + 31 * MIN);
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    expect((await runBillingBeat(t0 + 33 * MIN)).lateSettled).toBe(1);
  });
});
