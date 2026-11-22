import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { updateBillingConfig } from '@/lib/billing/config';
import { createOrder } from '@/lib/billing/create-order';
import { ORDERS_PER_HOUR, ORDERS_PER_HOUR_MOCK, ORDERS_PER_HOUR_REAL } from '@/lib/billing/orders';
import { enableZPay, member, setupBilling, stubGateway } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});
afterEach(() => vi.unstubAllGlobals());

const make = (user: ReturnType<typeof member>) =>
  createOrder({ user, planId: 'basic', periods: 1, payType: 'alipay', clientIp: '1.1.1.1' });

describe('order rate by payment mode (W2-8)', () => {
  it('allows 30 in mock mode and 10 with ZPay, and keeps the old export as the real limit', async () => {
    expect([ORDERS_PER_HOUR_MOCK, ORDERS_PER_HOUR_REAL, ORDERS_PER_HOUR]).toEqual([30, 10, 10]);
    const mockUser = member('mock-user');
    for (let i = 0; i < 30; i += 1) await make(mockUser);
    await expect(make(mockUser)).rejects.toMatchObject({ code: 'order_rate_limited', status: 429 });

    stubGateway();
    enableZPay(adminId);
    const realUser = member('real-user');
    for (let i = 0; i < 10; i += 1) await make(realUser);
    await expect(make(realUser)).rejects.toMatchObject({ code: 'order_rate_limited' });
  });

  it('applies the new tier immediately after a mode switch', async () => {
    stubGateway();
    const user = member('switch-user');
    for (let i = 0; i < 12; i += 1) await make(user);
    enableZPay(adminId);
    await expect(make(user)).rejects.toMatchObject({ code: 'order_rate_limited' });
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    await expect(make(user)).resolves.toBeTruthy();
  });
});
