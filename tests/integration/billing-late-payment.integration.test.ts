import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { updateBillingConfig } from '@/lib/billing/config';
import { createOrder } from '@/lib/billing/create-order';
import { runBillingBeat } from '@/lib/billing/maintenance';
import { getOrder } from '@/lib/billing/orders';
import { getSubscription } from '@/lib/billing/subscriptions';
import { resetDbForTests } from '@/lib/db';
import { bootstrapAdmin, createMemberUser } from '../unit/test-helpers';
import { startZPayStub, STUB_KEY, STUB_PID, type ZPayStub } from './billing-harness';

/**
 * AC-15 / AC-16 against a loopback ZPay over real sockets: a QR code paid after our own order
 * window closed is picked up by the next beats, and a dead or hanging gateway neither loses the
 * order nor holds the maintenance beat.
 */

const MIN = 60_000;
let zpay: ZPayStub;
let adminId = '';
let user: { id: string; username: string; role: string };
const t0 = Date.now();

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
  process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
  process.env.ADMIN_PASSWORD = 'integration-admin-password';
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.COOKIE_SECURE;
  resetDbForTests();
  zpay = await startZPayStub();
  adminId = bootstrapAdmin().id;
  updateBillingConfig(
    {
      paymentMode: 'zpay',
      confirm: 'ZPAY',
      siteUrl: 'https://router.example.com',
      zpay: { apiUrl: zpay.baseUrl, pid: STUB_PID, key: STUB_KEY },
    },
    adminId,
  );
  const created = createMemberUser('late-payer');
  user = { id: created.id, username: created.username, role: created.role };
}, 30_000);

afterAll(async () => {
  await zpay?.stop();
});

async function placeOrder(planId = 'basic') {
  const { order } = await createOrder(
    { user, planId, periods: 1, payType: 'alipay', clientIp: '127.0.0.1' },
    t0,
  );
  return order;
}

describe('late payment over real sockets', () => {
  it('expires the order, then opens the subscription within one beat of the late payment', async () => {
    const order = await placeOrder('basic');
    await runBillingBeat(t0 + 31 * MIN);
    expect(getOrder(order.id)?.status).toBe('expired');
    expect(getSubscription(user.id)).toBeNull();

    zpay.paid.set(order.outTradeNo, '0.10');
    const summary = await runBillingBeat(t0 + 32 * MIN);
    expect(summary.lateSettled).toBe(1);
    expect(getOrder(order.id)?.status).toBe('paid');
    expect(getSubscription(user.id)?.planId).toBe('basic');
  });

  it('keeps an expired order untouched while the gateway is down and recovers afterwards', async () => {
    const start = t0 + 60 * MIN;
    const { order } = await createOrder(
      { user, planId: 'advanced', periods: 1, payType: 'alipay', clientIp: '127.0.0.1' },
      start,
    );
    await runBillingBeat(start + 31 * MIN);
    expect(getOrder(order.id)?.status).toBe('expired');
    zpay.paid.set(order.outTradeNo, (order.amountCents / 100).toFixed(2));
    zpay.down = true;
    const during = await runBillingBeat(start + 33 * MIN);
    expect(during.lateSettled).toBe(0);
    expect(getOrder(order.id)?.status).toBe('expired');
    zpay.down = false;
    expect((await runBillingBeat(start + 35 * MIN)).lateSettled).toBe(1);
    expect(getOrder(order.id)?.status).toBe('paid');
  });

  it('is not held up by a gateway that never answers (AC-16)', async () => {
    const start = t0 + 120 * MIN;
    const { order } = await createOrder(
      { user, planId: 'enterprise', periods: 1, payType: 'alipay', clientIp: '127.0.0.1' },
      start,
    );
    zpay.hang = true;
    const began = Date.now();
    const summary = await runBillingBeat(start + 31 * MIN);
    const elapsed = Date.now() - began;
    zpay.hang = false;
    // one breaker budget (20 s) plus one query timeout (5 s) is the ceiling; a single hung
    // request opens the breaker so it ends after the first timeout
    expect(elapsed).toBeLessThan(20_000 + 5_000 + 2_000);
    expect(summary.expiredOrders).toBe(1);
    expect(getOrder(order.id)?.status).toBe('expired');
  }, 40_000);
});
