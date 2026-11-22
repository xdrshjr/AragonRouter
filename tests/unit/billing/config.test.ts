import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import {
  readBillingConfig,
  readZPayCredentials,
  toPublicConfig,
  updateBillingConfig,
} from '@/lib/billing/config';
import { queryAll } from '@/lib/db';
import { readSetting } from '@/lib/settings';
import {
  member,
  setupBilling,
  stubGateway,
  enableZPay,
  ZPAY_KEY,
  SITE_URL,
  ZPAY_API,
} from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});
afterEach(() => vi.unstubAllGlobals());

const FULL = {
  siteUrl: SITE_URL,
  zpay: { apiUrl: ZPAY_API, pid: '1001', key: ZPAY_KEY },
};

describe('billing config', () => {
  it('defaults to mock payment with enforcement on', () => {
    expect(readBillingConfig()).toMatchObject({
      paymentMode: 'mock',
      enforcement: 'on',
      orderTtlMinutes: 30,
    });
    expect(toPublicConfig().readiness).toEqual({
      zpayReady: false,
      missing: ['apiUrl', 'pid', 'key', 'siteUrl'],
    });
  });

  it('refuses to switch to zpay with an incomplete configuration and lists what is missing', () => {
    try {
      updateBillingConfig({ paymentMode: 'zpay', confirm: 'ZPAY' }, adminId);
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toMatchObject({ code: 'billing_not_configured', status: 400 });
      expect((error as { extra: { missing: string[] } }).extra.missing).toContain('key');
    }
  });

  it('requires the ZPAY confirmation word to switch', () => {
    expect(() => updateBillingConfig({ paymentMode: 'zpay', ...FULL }, adminId)).toThrow(
      expect.objectContaining({ code: 'confirmation_required' }),
    );
    expect(() =>
      updateBillingConfig({ paymentMode: 'zpay', confirm: 'zpay', ...FULL }, adminId),
    ).toThrow(expect.objectContaining({ code: 'confirmation_required' }));
    expect(readBillingConfig().paymentMode).toBe('mock');
  });

  it('stores the key sealed, never returns it, and exposes only a hint', () => {
    enableZPay(adminId);
    const sealed = readSetting('billing.zpay.key_enc');
    expect(sealed).toBeTruthy();
    expect(sealed).not.toContain(ZPAY_KEY);
    const pub = JSON.stringify(toPublicConfig());
    expect(pub).not.toContain(ZPAY_KEY);
    expect(toPublicConfig().zpay).toMatchObject({ keyConfigured: true, keyHint: '••••9f3a' });
    expect(readZPayCredentials()?.key).toBe(ZPAY_KEY);
    expect(toPublicConfig().notifyUrl).toBe(`${SITE_URL}/api/billing/zpay/notify`);
  });

  it('keeps the existing key when the patch omits it', () => {
    enableZPay(adminId);
    updateBillingConfig({ orderTtlMinutes: 45 }, adminId);
    expect(readZPayCredentials()?.key).toBe(ZPAY_KEY);
    expect(readBillingConfig().orderTtlMinutes).toBe(45);
  });

  it('refuses to clear the key while in zpay mode (key_in_use)', () => {
    enableZPay(adminId);
    expect(() => updateBillingConfig({ zpay: { key: null } }, adminId)).toThrow(
      expect.objectContaining({ code: 'key_in_use', status: 409 }),
    );
  });

  it('refuses to clear the key while a zpay order is in flight even after switching back to mock (RV-2)', async () => {
    stubGateway();
    enableZPay(adminId);
    const user = member();
    await createOrder({
      user,
      planId: 'basic',
      periods: 1,
      payType: 'alipay',
      clientIp: '1.2.3.4',
    });
    updateBillingConfig({ paymentMode: 'mock' }, adminId);
    expect(() => updateBillingConfig({ zpay: { key: null } }, adminId)).toThrow(
      expect.objectContaining({ code: 'key_in_use' }),
    );
    expect(() => updateBillingConfig({ zpay: { key: 'another-key-1234' } }, adminId)).not.toThrow();
  });

  it('allows clearing the key in mock mode with nothing in flight', () => {
    updateBillingConfig(FULL, adminId);
    updateBillingConfig({ zpay: { key: null } }, adminId);
    expect(readBillingConfig().zpay.keyConfigured).toBe(false);
    expect(readSetting('billing.zpay.key_enc')).toBeNull();
  });

  it.each([
    [{ siteUrl: 'ftp://x.test' }],
    [{ siteUrl: 'https://x.test/?a=1' }],
    [{ siteUrl: 'nope' }],
    [{ orderTtlMinutes: 4 }],
    [{ orderTtlMinutes: 1441 }],
    [{ enforcement: 'maybe' }],
    [{ zpay: { pid: 'bad pid' } }],
    [{ zpay: { channels: [] } }],
    [{ zpay: { channels: ['paypal'] } }],
    [{ zpay: { apiUrl: 'javascript:alert(1)' } }],
    [{ zpay: { key: 'short' } }],
    [{ paymentMode: 'stripe' }],
  ])('rejects %j', (patch) => {
    expect(() => updateBillingConfig(patch as never, adminId)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });

  it('normalises URLs (trailing slash dropped)', () => {
    updateBillingConfig(
      { siteUrl: 'https://router.example.com/', zpay: { apiUrl: 'https://zpay.test///' } },
      adminId,
    );
    expect(readBillingConfig().siteUrl).toBe('https://router.example.com');
    expect(readBillingConfig().zpay.apiUrl).toBe('https://zpay.test');
  });

  it('audits changed field names, never values', () => {
    enableZPay(adminId);
    const rows = queryAll<{ kind: string; detail: string }>(
      "SELECT kind, detail FROM subscription_events WHERE kind IN ('mode_changed', 'config_updated')",
    );
    expect(rows.map((row) => row.kind)).toContain('mode_changed');
    const text = JSON.stringify(rows);
    expect(text).toContain('zpay.key');
    expect(text).not.toContain(ZPAY_KEY);
    expect(text).not.toContain(SITE_URL);
  });
});
