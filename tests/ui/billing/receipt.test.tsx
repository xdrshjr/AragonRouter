/**
 * The member receipt (spec 15.3 W2-7): a simulated order is marked everywhere, a real one has no
 * watermark, a refund says so, and an absent gateway reference is not printed as an empty row.
 */

import { describe, expect, it } from 'vitest';
import { ReceiptBody } from '@/components/console/billing/ReceiptDialog';
import { receiptViewOf } from '@/components/console/billing/receipt-state';
import {
  hasReceipt,
  orderBadgeOf,
  showsLatePaymentHint,
} from '@/components/console/billing/billing-copy';
import { renderWithLocale } from '../support/i18n';
import { orderView } from './support/fixtures';

const REAL = {
  provider: 'zpay',
  payType: 'alipay',
  status: 'paid',
  delivery: 'delivered',
  tradeNo: 'ZT20261122001',
  paidAt: 1_795_000_000_000,
} as const;

const body = (patch: Parameters<typeof orderView>[0], locale: 'en' | 'zh-CN' = 'en') =>
  renderWithLocale(<ReceiptBody order={orderView(patch)} />, locale);

describe('receiptViewOf', () => {
  it('marks a mock order and drops any gateway reference it might carry', () => {
    expect(receiptViewOf(orderView({ provider: 'mock', tradeNo: 'X' }))).toMatchObject({
      isMock: true,
      tradeNo: null,
    });
  });

  it('keeps the gateway reference of a real order and omits an empty one', () => {
    expect(receiptViewOf(orderView(REAL)).tradeNo).toBe('ZT20261122001');
    expect(receiptViewOf(orderView({ ...REAL, tradeNo: null })).tradeNo).toBeNull();
    expect(receiptViewOf(orderView({ ...REAL, tradeNo: '' })).tradeNo).toBeNull();
  });

  it('reads the refunded state and the credit', () => {
    expect(receiptViewOf(orderView({ status: 'refunded' })).isRefunded).toBe(true);
    expect(receiptViewOf(orderView({ creditCents: 5 })).showCredit).toBe(true);
    expect(receiptViewOf(orderView({ creditCents: 0 })).showCredit).toBe(false);
  });
});

describe('the receipt markup', () => {
  it('carries the badge, the notice and the watermark for a simulated order', () => {
    const html = body({ provider: 'mock', status: 'paid', paidAt: 1_795_000_000_000 });
    expect(html).toContain('data-testid="mock-badge"');
    expect(html).toContain('not a real transaction receipt');
    expect(html).toContain('data-testid="receipt-watermark"');
  });

  it('has neither mark for a real order and shows its gateway reference', () => {
    const html = body(REAL);
    expect(html).not.toContain('data-testid="mock-badge"');
    expect(html).not.toContain('receipt-watermark');
    expect(html).toContain('ZT20261122001');
    expect(html).toContain('Gateway reference');
  });

  it('prints no gateway-reference row when there is none', () => {
    expect(body({ ...REAL, tradeNo: null })).not.toContain('Gateway reference');
  });

  it('states a refund and where it is handled', () => {
    const html = body({ ...REAL, status: 'refunded' });
    expect(html).toContain('data-testid="receipt-refund-note"');
    expect(html).toContain('refunded');
    expect(html).toContain('payment channel');
  });

  it('shows when the refund was recorded, when the server says so', () => {
    const at = Date.UTC(2026, 10, 21, 8, 30, 0);
    expect(body({ ...REAL, status: 'refunded', refundedAt: at })).toContain('Refunded ·');
    expect(body({ ...REAL, status: 'refunded', refundedAt: null })).not.toContain('Refunded ·');
  });

  it('shows the credit line only for an upgrade that deducted something', () => {
    expect(body({ ...REAL, creditCents: 5, listCents: 20, amountCents: 15 })).toContain('Credit');
    expect(body(REAL)).not.toContain('Credit');
  });

  it('is available in Chinese', () => {
    expect(body(REAL, 'zh-CN')).toContain('收据');
  });
});

describe('order history rules', () => {
  it('offers a receipt only for money that moved', () => {
    expect(hasReceipt(orderView({ status: 'paid' }))).toBe(true);
    expect(hasReceipt(orderView({ status: 'refunded' }))).toBe(true);
    for (const status of ['pending', 'failed', 'cancelled', 'expired'] as const) {
      expect(hasReceipt(orderView({ status }))).toBe(false);
    }
  });

  it('labels a paid but undelivered order as pending review, in warning tone', () => {
    expect(orderBadgeOf(orderView({ status: 'paid', delivery: 'pending_review' }))).toEqual({
      key: 'billing.orders.paidPending',
      tone: 'warning',
    });
    expect(orderBadgeOf(orderView({ status: 'paid', delivery: 'delivered' }))).toEqual({
      key: 'billing.orderStatus.paid',
      tone: 'success',
    });
    // A resolved order is simply "paid": the subscription was handled by hand.
    expect(orderBadgeOf(orderView({ status: 'paid', delivery: 'delivered' })).key).not.toContain(
      'Pending',
    );
  });

  it('hints that a closed real-payment order is still picked up', () => {
    expect(showsLatePaymentHint(orderView({ provider: 'zpay', status: 'expired' }))).toBe(true);
    expect(showsLatePaymentHint(orderView({ provider: 'zpay', status: 'cancelled' }))).toBe(true);
    expect(showsLatePaymentHint(orderView({ provider: 'mock', status: 'expired' }))).toBe(false);
    expect(showsLatePaymentHint(orderView({ provider: 'zpay', status: 'paid' }))).toBe(false);
  });
});
