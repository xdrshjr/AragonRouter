import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { getOrder } from '@/lib/billing/orders';
import {
  isBillingBeatScheduled,
  runBillingBeat,
  startBillingMaintenance,
  stopBillingMaintenanceForTests,
} from '@/lib/billing/maintenance';
import { DAY_MS } from '@/lib/billing/pricing';
import { applySubscriptionChange, getSubscription } from '@/lib/billing/subscriptions';
import { execute, queryAll } from '@/lib/db';
import { enableZPay, keyFor, member, setupBilling, stubGateway } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
  delete process.env.BILLING_JOBS;
});
afterEach(() => {
  vi.unstubAllGlobals();
  stopBillingMaintenanceForTests();
  delete process.env.BILLING_JOBS;
});

describe('runBillingBeat', () => {
  it('expires subscriptions whose period has ended', async () => {
    const user = member();
    const now = Date.now();
    applySubscriptionChange(
      {
        userId: user.id,
        next: {
          planId: 'basic',
          source: 'purchase',
          periodStart: now - 40 * DAY_MS,
          periodEnd: now - 1,
          pricePaidCents: 10,
        },
        event: 'activated',
        actor: 't',
      },
      now - 40 * DAY_MS,
    );
    const summary = await runBillingBeat(now);
    expect(summary.expiredSubscriptions).toBe(1);
    expect(getSubscription(user.id)).toBeNull();
  });

  it('expires an overdue mock order and leaves a fresh one alone', async () => {
    const user = member();
    const now = Date.now();
    const { order } = await createOrder(
      { user, planId: 'basic', periods: 1, clientIp: '1.1.1.1' },
      now,
    );
    await runBillingBeat(now);
    expect(getOrder(order.id)?.status).toBe('pending');
    const summary = await runBillingBeat(now + 31 * 60_000);
    expect(summary.expiredOrders).toBe(1);
    expect(getOrder(order.id)?.status).toBe('expired');
  });

  it('settles an overdue zpay order the gateway reports as paid instead of expiring it (R2)', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const user = member();
    const now = Date.now();
    const { order } = await createOrder(
      { user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' },
      now,
    );
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    const summary = await runBillingBeat(now + 31 * 60_000);
    expect(summary.settledOrders).toBe(1);
    expect(getOrder(order.id)?.status).toBe('paid');
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('falls back to an active query for a pending zpay order whose notification never came, throttled', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const user = member();
    const now = Date.now();
    const { order } = await createOrder(
      { user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' },
      now,
    );
    const queries = () => gateway.calls.filter((c) => c.url.includes('/api.php')).length;
    await runBillingBeat(now + 10_000); // younger than 20 s: not queried yet
    expect(queries()).toBe(0);
    await runBillingBeat(now + 25_000);
    expect(queries()).toBe(1);
    await runBillingBeat(now + 30_000); // inside the 15 s throttle
    expect(queries()).toBe(1);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    await runBillingBeat(now + 45_000);
    expect(getOrder(order.id)?.status).toBe('paid');
  });

  it('still settles a real payment after the mode was switched back to mock (RV-2)', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const { updateBillingConfig } = await import('@/lib/billing/config');
    const user = member();
    const now = Date.now();
    const { order } = await createOrder(
      { user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' },
      now,
    );
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    await runBillingBeat(now + 25_000);
    expect(getOrder(order.id)?.status).toBe('paid');
  });

  it('prunes old windows and events and failed orders but keeps paid and refunded orders', async () => {
    const user = member();
    const now = Date.now();
    const old = now - 800 * DAY_MS;
    execute(
      'INSERT INTO plan_usage (user_id, window_start, requests, input_tokens, output_tokens, updated_at) VALUES (?, ?, 1, 0, 0, 0)',
      [user.id, old],
    );
    execute(
      "INSERT INTO subscription_events (id, user_id, kind, actor, created_at) VALUES ('e1', ?, 'activated', 's', ?)",
      [user.id, old],
    );
    const order = (status: string, id: string) =>
      execute(
        `INSERT INTO payment_orders (id, out_trade_no, user_id, username_snapshot, plan_id, periods, action, list_cents,
         credit_cents, amount_cents, provider, pay_type, status, snapshot_json, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, 'u', 'basic', 1, 'new', 10, 0, 10, 'mock', 'mock', ?, '{}', 1, ?, ?)`,
        [id, `AR${id}`, user.id, status, old, old],
      );
    order('failed', 'o1');
    order('paid', 'o2');
    order('refunded', 'o3');
    order('expired', 'o4');
    await runBillingBeat(now);
    expect(queries('plan_usage')).toBe(0);
    expect(queries('subscription_events')).toBe(0);
    expect(
      queryAll<{ id: string }>('SELECT id FROM payment_orders ORDER BY id').map((r) => r.id),
    ).toEqual(['o2', 'o3']);
  });

  it('one failing duty never stops the others', async () => {
    const user = member();
    const now = Date.now();
    applySubscriptionChange(
      {
        userId: user.id,
        next: {
          planId: 'basic',
          source: 'purchase',
          periodStart: now - 40 * DAY_MS,
          periodEnd: now - 1,
          pricePaidCents: 10,
        },
        event: 'activated',
        actor: 't',
      },
      now - 40 * DAY_MS,
    );
    execute('ALTER TABLE payment_orders RENAME TO orders_hidden');
    const summary = await runBillingBeat(now);
    execute('ALTER TABLE orders_hidden RENAME TO payment_orders');
    expect(summary.expiredSubscriptions).toBe(1);
  });
});

describe('scheduling', () => {
  it('does not start a timer with BILLING_JOBS=off, but still seeds the plans', () => {
    process.env.BILLING_JOBS = 'off';
    startBillingMaintenance();
    expect(isBillingBeatScheduled()).toBe(false);
    expect(queryAll('SELECT id FROM billing_plans')).toHaveLength(4);
  });

  it('starts exactly one timer by default', () => {
    startBillingMaintenance();
    startBillingMaintenance();
    expect(isBillingBeatScheduled()).toBe(true);
  });

  it('keeps its keys in the working gate when the beat is off (AC-10)', async () => {
    process.env.BILLING_JOBS = 'off';
    const user = member();
    keyFor(user.id);
    expect(queryAll('SELECT id FROM api_keys')).toHaveLength(1);
  });
});

function queries(table: string): number {
  return queryAll(`SELECT 1 FROM ${table}`).length;
}
