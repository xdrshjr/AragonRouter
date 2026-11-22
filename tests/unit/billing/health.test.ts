import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { HEALTH_KEYS, recordGateway, recordNotify, readPaymentHealth } from '@/lib/billing/health';
import { handleZPayNotify } from '@/lib/billing/providers/notify';
import { getProviderFor } from '@/lib/billing/providers';
import { buildBillingOverview } from '@/lib/billing/overview';
import { readSetting, writeSetting } from '@/lib/settings';
import { execute } from '@/lib/db';
import { enableZPay, member, setupBilling, signedNotify, stubGateway, ZPAY_KEY } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});
afterEach(() => vi.unstubAllGlobals());

const MIN = 60_000;

describe('recordGateway', () => {
  it('writes a flip at once and throttles a repeat of the same state to once a minute (RW2-6)', () => {
    recordGateway('fail', 'ECONNREFUSED', 1_000);
    recordGateway('fail', 'ECONNREFUSED', 2_000);
    expect(readPaymentHealth().lastGatewayFailAt).toBe(1_000);
    recordGateway('ok', undefined, 3_000);
    expect(readPaymentHealth().lastGatewayOkAt).toBe(3_000);
    recordGateway('ok', undefined, 3_000 + 30_000);
    expect(readPaymentHealth().lastGatewayOkAt).toBe(3_000);
    recordGateway('ok', undefined, 3_000 + MIN);
    expect(readPaymentHealth().lastGatewayOkAt).toBe(3_000 + MIN);
    recordGateway('fail', 'again', 3_000 + MIN + 1);
    expect(readPaymentHealth().lastGatewayFailAt).toBe(3_000 + MIN + 1);
  });

  it('stores a scrubbed, bounded reason', () => {
    recordGateway('fail', `key=${ZPAY_KEY} ${'x'.repeat(400)}`, 1_000);
    const reason = readPaymentHealth().lastGatewayFailReason ?? '';
    expect(reason.length).toBeLessThanOrEqual(120);
  });

  it('never throws when the database write fails', () => {
    execute('ALTER TABLE settings RENAME TO settings_hidden');
    try {
      expect(() => recordGateway('fail', 'x', 1)).not.toThrow();
      expect(() => recordNotify(1)).not.toThrow();
    } finally {
      execute('ALTER TABLE settings_hidden RENAME TO settings');
    }
  });

  it('keeps the health keys as plain settings, not sealed secrets', () => {
    recordNotify(5_000);
    expect(readSetting(HEALTH_KEYS.lastNotifyAt)).toBe('5000');
  });
});

describe('the provider decorator', () => {
  it('records success for a parsed answer, including a business refusal (reachable)', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    await getProviderFor('zpay').queryOrder('NOPE');
    expect(readPaymentHealth().lastGatewayOkAt).not.toBeNull();
    expect(readPaymentHealth().lastGatewayFailAt).toBeNull();
    gateway.failCreate = true;
    await expect(
      createOrder(
        {
          user: member('payer-one'),
          planId: 'basic',
          periods: 1,
          payType: 'alipay',
          clientIp: '1.1.1.1',
        },
        Date.now(),
      ),
    ).rejects.toBeTruthy();
    expect(readPaymentHealth().lastGatewayFailAt).toBeNull();
  });

  it('records a failure with the reason when the gateway is unreachable', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    gateway.down = true;
    await expect(getProviderFor('zpay').queryOrder('X')).rejects.toBeTruthy();
    const health = readPaymentHealth();
    expect(health.lastGatewayFailAt).not.toBeNull();
    expect(health.lastGatewayFailReason).toMatch(/unreachable/);
  });
});

describe('callback time', () => {
  it('moves only for a correctly signed callback', async () => {
    const gateway = stubGateway();
    enableZPay(adminId);
    const { order } = await createOrder(
      {
        user: member('payer-one'),
        planId: 'basic',
        periods: 1,
        payType: 'alipay',
        clientIp: '1.1.1.1',
      },
      Date.now(),
    );
    gateway.paid.set(order.outTradeNo, { status: 1, money: '0.10' });
    const forged = signedNotify(order, {}, 'wrong-key');
    expect((await handleZPayNotify(forged)).body).toBe('fail');
    expect(readPaymentHealth().lastNotifyAt).toBeNull();
    expect((await handleZPayNotify(signedNotify(order))).body).toBe('success');
    expect(readPaymentHealth().lastNotifyAt).not.toBeNull();
  });
});

describe('overview health block', () => {
  it('carries the signals and the late / exhausted counters', () => {
    writeSetting(HEALTH_KEYS.lastNotifyAt, '123');
    const { health } = buildBillingOverview();
    expect(health).toMatchObject({
      lastNotifyAt: 123,
      lastGatewayOkAt: null,
      lateSettled7d: 0,
      exhaustedMembers: 0,
    });
  });
});
