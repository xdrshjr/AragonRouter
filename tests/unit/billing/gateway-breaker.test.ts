import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { createGatewayBreaker } from '@/lib/billing/gateway-breaker';
import { runBillingBeat } from '@/lib/billing/maintenance';
import { getOrder } from '@/lib/billing/orders';
import type { PaymentProvider } from '@/lib/billing/providers';
import { applySubscriptionChange, getSubscription } from '@/lib/billing/subscriptions';
import { DAY_MS } from '@/lib/billing/pricing';
import { queryAll } from '@/lib/db';
import { enableZPay, member, setupBilling, stubGateway, type GatewayStub } from './fixtures';

const MIN = 60_000;
let adminId = '';
let stub: GatewayStub;
let t0 = 0;

beforeEach(() => {
  adminId = setupBilling().adminId;
  stub = stubGateway();
  enableZPay(adminId);
  t0 = Date.now();
});
afterEach(() => vi.unstubAllGlobals());

async function zpayOrder(name: string, at = t0) {
  const { order } = await createOrder(
    { user: member(name), planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' },
    at,
  );
  return order;
}

function provider(queryOrder: PaymentProvider['queryOrder']): PaymentProvider {
  return { id: 'zpay', createPayment: vi.fn(), queryOrder };
}

describe('createGatewayBreaker', () => {
  it('opens on the first failure and then answers unknown without a request', async () => {
    const order = await zpayOrder('user-a');
    const queryOrder = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const breaker = createGatewayBreaker({ gateway: provider(queryOrder) });
    expect(await breaker.ask(order)).toEqual({ state: 'unknown' });
    expect(breaker.tripped).toBe(true);
    expect(await breaker.ask(order)).toEqual({ state: 'unknown' });
    expect(queryOrder).toHaveBeenCalledTimes(1);
  });

  it('opens once the beat budget is spent', async () => {
    const order = await zpayOrder('user-a');
    let clock = 0;
    const queryOrder = vi.fn().mockResolvedValue({ paid: false });
    const breaker = createGatewayBreaker({
      gateway: provider(queryOrder),
      budgetMs: 100,
      clock: () => clock,
    });
    expect(await breaker.ask(order)).toEqual({ state: 'unpaid' });
    clock = 101;
    expect(await breaker.ask(order)).toEqual({ state: 'unknown' });
    expect(queryOrder).toHaveBeenCalledTimes(1);
  });

  it('classifies paid, mismatch and unpaid; a business "not found" is not a failure', async () => {
    const order = await zpayOrder('user-a');
    const answers = [
      { paid: true, tradeNo: 'T1', amountCents: 10 },
      { paid: true, amountCents: 5 },
      { paid: false },
    ];
    const queryOrder = vi.fn(async () => answers.shift() ?? { paid: false });
    const breaker = createGatewayBreaker({ gateway: provider(queryOrder) });
    expect(await breaker.ask(order)).toEqual({ state: 'paid', tradeNo: 'T1' });
    expect(await breaker.ask(order)).toEqual({ state: 'mismatch', gatewayCents: 5 });
    expect(await breaker.ask(order)).toEqual({ state: 'unpaid' });
    expect(breaker.tripped).toBe(false);
  });

  it('times out a gateway that never answers', async () => {
    const order = await zpayOrder('user-a');
    const hang = provider(() => new Promise(() => undefined));
    const breaker = createGatewayBreaker({ gateway: hang, timeoutMs: 20 });
    expect(await breaker.ask(order)).toEqual({ state: 'unknown' });
    expect(breaker.tripped).toBe(true);
  });
});

describe('runBillingBeat with a slow or dead gateway', () => {
  it('returns within budget + one timeout and still expires subscriptions and prunes', async () => {
    const order = await zpayOrder('user-a');
    const other = member('expiring');
    applySubscriptionChange(
      {
        userId: other.id,
        next: {
          planId: 'basic',
          source: 'purchase',
          periodStart: t0 - 40 * DAY_MS,
          periodEnd: t0 - 1,
          pricePaidCents: 10,
        },
        event: 'activated',
        actor: 't',
      },
      t0 - 40 * DAY_MS,
    );
    const hang = provider(() => new Promise(() => undefined));
    const started = Date.now();
    const summary = await runBillingBeat(t0 + 31 * MIN, { gateway: hang });
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(summary.expiredSubscriptions).toBe(1);
    expect(getSubscription(other.id)).toBeNull();
    expect(summary.expiredOrders).toBe(1);
    expect(getOrder(order.id)?.status).toBe('expired');
  }, 15_000);

  it('expires locally on unknown and a later sweep rescues the late payment (B-13)', async () => {
    const order = await zpayOrder('user-a');
    stub.down = true;
    await runBillingBeat(t0 + 31 * MIN);
    expect(getOrder(order.id)?.status).toBe('expired');
    stub.down = false;
    stub.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    await runBillingBeat(t0 + 32 * MIN);
    expect(getOrder(order.id)?.status).toBe('paid');
  });

  it('does not trip on HTTP 200 with a business error (order not found)', async () => {
    const first = await zpayOrder('user-a');
    const second = await zpayOrder('user-b');
    await runBillingBeat(t0 + 31 * MIN);
    stub.paid.set(second.outTradeNo, { status: 1, money: '0.10' });
    await runBillingBeat(t0 + 32 * MIN);
    expect(getOrder(first.id)?.status).toBe('expired');
    expect(getOrder(second.id)?.status).toBe('paid');
  });

  it('rotates pending queries by last_queried_at so newer orders are not starved (RW2-12)', async () => {
    const orders = [] as Awaited<ReturnType<typeof zpayOrder>>[];
    for (let i = 0; i < 25; i += 1) orders.push(await zpayOrder(`mem-${i}`, t0 - 60_000 + i));
    const newest = orders[orders.length - 1]!;
    const asked = () =>
      queryAll<{ id: string }>('SELECT id FROM payment_orders WHERE last_queried_at IS NOT NULL')
        .length;
    await runBillingBeat(t0);
    expect(asked()).toBe(20);
    await runBillingBeat(t0 + 20_000);
    expect(getOrder(newest.id)?.lastQueriedAt).not.toBeNull();
  });
});
