/**
 * The "Payment and subscriptions" card's pure half: the secret never comes back into the form,
 * a save sends only what changed, switching to real payment needs the word ZPAY, and the card
 * lists what is still missing before it can be switched on.
 */

import { describe, expect, it } from 'vitest';
import type { BillingConfigView } from '@/components/console/api';
import {
  DEFAULT_PAYMENT_FORM,
  MISSING_FIELD_KEYS,
  ZPAY_CONFIRM_WORD,
  buildConfigPatch,
  formValuesOf,
  isConfirmWordMatch,
  isLeavingZpay,
  isPaymentFormDirty,
  missingZpayFields,
  needsZpayConfirmation,
  previewNotifyUrl,
  validatePaymentForm,
  type PaymentFormValues,
} from '@/components/console/settings/payment-settings-form';
import { en, zh } from '../support/i18n';

function config(overrides: Partial<BillingConfigView> = {}): BillingConfigView {
  return {
    paymentMode: 'mock',
    enforcement: 'on',
    siteUrl: 'https://router.example.com',
    orderTtlMinutes: 30,
    zpay: {
      apiUrl: 'https://zpayz.cn',
      pid: '2025',
      keyConfigured: true,
      keyHint: '••••ab12',
      channels: ['alipay', 'wxpay'],
      verifyWithQuery: true,
    },
    notifyUrl: 'https://router.example.com/api/billing/zpay/notify',
    readiness: { zpayReady: true, missing: [] },
    updatedAt: 1,
    warnings: [],
    ...overrides,
  };
}

function edited(base: BillingConfigView, patch: Partial<PaymentFormValues>): PaymentFormValues {
  return { ...formValuesOf(base), ...patch };
}

describe('the secret is write-only', () => {
  it('never puts a stored secret into the form: the key field always starts empty', () => {
    const values = formValuesOf(config());
    expect(values.key).toBe('');
    expect(JSON.stringify(values)).not.toContain('ab12');
  });

  it('leaves zpay.key out of a save unless one was typed (empty = keep the stored secret)', () => {
    const base = config();
    const patch = buildConfigPatch(edited(base, { pid: '2026' }), base);
    expect(patch).toEqual({ zpay: { pid: '2026' } });
    expect(JSON.stringify(patch)).not.toContain('"key"');
  });

  it('sends a typed replacement exactly once, as the only secret in the body', () => {
    const base = config();
    const patch = buildConfigPatch(edited(base, { key: 'new-secret' }), base);
    expect(patch).toEqual({ zpay: { key: 'new-secret' } });
  });

  it('counts a typed secret as a change, so the save button wakes up', () => {
    const base = config();
    expect(isPaymentFormDirty(formValuesOf(base), base)).toBe(false);
    expect(isPaymentFormDirty(edited(base, { key: 'x' }), base)).toBe(true);
  });
});

describe('switching to real payment', () => {
  it('needs the confirmation word only when the mode really changes to zpay', () => {
    const mock = config();
    const zpay = config({ paymentMode: 'zpay' });
    expect(needsZpayConfirmation(edited(mock, { paymentMode: 'zpay' }), mock)).toBe(true);
    expect(needsZpayConfirmation(edited(zpay, { pid: '1' }), zpay)).toBe(false);
    expect(needsZpayConfirmation(formValuesOf(mock), mock)).toBe(false);
  });

  it('puts confirm: "ZPAY" into the patch exactly when switching on', () => {
    const mock = config();
    const on = buildConfigPatch(edited(mock, { paymentMode: 'zpay' }), mock);
    expect(on).toEqual({ paymentMode: 'zpay', confirm: 'ZPAY' });
    const back = config({ paymentMode: 'zpay' });
    const off = buildConfigPatch(edited(back, { paymentMode: 'mock' }), back);
    expect(off).toEqual({ paymentMode: 'mock' });
    expect(ZPAY_CONFIRM_WORD).toBe('ZPAY');
  });

  it('accepts only the exact word, ignoring edge whitespace, not case', () => {
    expect(isConfirmWordMatch('ZPAY')).toBe(true);
    expect(isConfirmWordMatch('  ZPAY ')).toBe(true);
    for (const wrong of ['zpay', 'ZPA', 'ZPAYY', '', 'Z PAY']) {
      expect(isConfirmWordMatch(wrong), wrong).toBe(false);
    }
  });

  it('recognises leaving real payment, where in-flight orders deserve a warning', () => {
    const real = config({ paymentMode: 'zpay' });
    expect(isLeavingZpay(edited(real, { paymentMode: 'mock' }), real)).toBe(true);
    expect(isLeavingZpay(formValuesOf(real), real)).toBe(false);
    expect(isLeavingZpay(formValuesOf(config()), config())).toBe(false);
  });
});

describe('what is still missing', () => {
  it('lists every empty requirement, counting a stored secret as present', () => {
    const empty = config({
      siteUrl: '',
      zpay: { ...config().zpay, apiUrl: '', pid: '', keyConfigured: false, keyHint: null },
    });
    expect(missingZpayFields(formValuesOf(empty), empty)).toEqual([
      'siteUrl',
      'apiUrl',
      'pid',
      'key',
    ]);
    expect(missingZpayFields(formValuesOf(config()), config())).toEqual([]);
  });

  it('stops asking for the key once one is being typed', () => {
    const noKey = config({ zpay: { ...config().zpay, keyConfigured: false, keyHint: null } });
    expect(missingZpayFields(formValuesOf(noKey), noKey)).toEqual(['key']);
    expect(missingZpayFields(edited(noKey, { key: 'abc' }), noKey)).toEqual([]);
  });

  it('has a sentence for each missing field in both languages', () => {
    for (const key of Object.values(MISSING_FIELD_KEYS)) {
      expect(en(key).length).toBeGreaterThan(0);
      expect(zh(key)).toMatch(/[一-鿿]/);
    }
  });
});

describe('validation mirrors the server', () => {
  const ok = (patch: Partial<PaymentFormValues>): Record<string, string> =>
    validatePaymentForm({ ...DEFAULT_PAYMENT_FORM, ...patch }) as Record<string, string>;

  it('accepts the defaults and a well-formed configuration', () => {
    expect(ok({})).toEqual({});
    expect(
      ok({
        siteUrl: 'https://router.example.com:8443/base',
        apiUrl: 'http://zpayz.cn',
        pid: 'A_b-9',
        orderTtlMinutes: '1440',
      }),
    ).toEqual({});
  });

  it('rejects an address with a query, a hash or no scheme', () => {
    for (const bad of ['router.example.com', 'https://x/?a=1', 'https://x/#top', 'ftp://x']) {
      expect(ok({ siteUrl: bad }).siteUrl, bad).toBe('billing.settings.errSiteUrl');
    }
    expect(ok({ apiUrl: 'zpay' }).apiUrl).toBe('billing.settings.errApiUrl');
  });

  it('bounds the merchant id, the lifetime and the channel list', () => {
    expect(ok({ pid: 'x'.repeat(33) }).pid).toBe('billing.settings.errPid');
    expect(ok({ pid: 'a b' }).pid).toBe('billing.settings.errPid');
    for (const bad of ['4', '1441', '12.5', 'abc', '']) {
      expect(ok({ orderTtlMinutes: bad }).orderTtlMinutes, bad).toBe('billing.settings.errTtl');
    }
    expect(ok({ channels: [] }).channels).toBe('billing.settings.errChannels');
  });
});

describe('the patch only carries changes', () => {
  it('is empty for an untouched form and trims a trailing slash from addresses', () => {
    const base = config();
    expect(buildConfigPatch(formValuesOf(base), base)).toEqual({});
    const patch = buildConfigPatch(
      edited(base, { siteUrl: 'https://new.example.com/', apiUrl: 'https://api.example.com//' }),
      base,
    );
    expect(patch).toEqual({
      siteUrl: 'https://new.example.com',
      zpay: { apiUrl: 'https://api.example.com' },
    });
  });

  it('converts the lifetime to a number and sends channels as a list', () => {
    const base = config();
    const patch = buildConfigPatch(
      edited(base, { orderTtlMinutes: '45', channels: ['wxpay'], verifyWithQuery: false }),
      base,
    );
    expect(patch).toEqual({
      orderTtlMinutes: 45,
      zpay: { channels: ['wxpay'], verifyWithQuery: false },
    });
  });

  it('toggles enforcement on its own', () => {
    const base = config();
    expect(buildConfigPatch(edited(base, { enforcement: 'off' }), base)).toEqual({
      enforcement: 'off',
    });
  });

  it('previews the callback address the server will compute', () => {
    expect(previewNotifyUrl('https://router.example.com/')).toBe(
      'https://router.example.com/api/billing/zpay/notify',
    );
    expect(previewNotifyUrl('  ')).toBe('');
  });
});
