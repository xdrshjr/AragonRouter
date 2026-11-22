import { beforeEach, describe, expect, it } from 'vitest';

import { createOrder } from '@/lib/billing/create-order';
import { getOrder, listOrders } from '@/lib/billing/orders';
import { settleOrder } from '@/lib/billing/settle';
import { updateSubscription, grantSubscription } from '@/lib/billing/subscription-admin';
import type { PaymentOrder } from '@/lib/billing/types';
import { deliveryOf, toAdminOrderRow, toOrderView } from '@/lib/billing/views';
import { execute } from '@/lib/db';
import { member, setupBilling } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});

const order = (patch: Partial<PaymentOrder>): PaymentOrder =>
  ({
    status: 'paid',
    fulfilledAt: 1,
    paidAt: 10,
    expiresAt: 20,
    tradeNo: 'T1',
    snapshot: { planNameZh: '基础版', planNameEn: 'Basic' },
    usernameSnapshot: 'someone',
    ...patch,
  }) as PaymentOrder;

describe('deliveryOf', () => {
  it.each([
    ['paid and fulfilled', { status: 'paid', fulfilledAt: 5 }, 'delivered'],
    ['paid but not fulfilled', { status: 'paid', fulfilledAt: null }, 'pending_review'],
    ['pending', { status: 'pending', fulfilledAt: null }, 'not_applicable'],
    ['expired', { status: 'expired', fulfilledAt: null }, 'not_applicable'],
    ['failed', { status: 'failed', fulfilledAt: null }, 'not_applicable'],
    ['cancelled', { status: 'cancelled', fulfilledAt: null }, 'not_applicable'],
    ['refunded', { status: 'refunded', fulfilledAt: 5 }, 'not_applicable'],
  ] as const)('%s', (_name, patch, expected) => {
    expect(deliveryOf(order(patch))).toBe(expected);
  });
});

describe('toOrderView', () => {
  it('flags money that arrived after the validity window', () => {
    expect(toOrderView(order({ paidAt: 21, expiresAt: 20 })).paidLate).toBe(true);
    expect(toOrderView(order({ paidAt: 20, expiresAt: 20 })).paidLate).toBe(false);
    expect(toOrderView(order({ paidAt: null, status: 'pending' })).paidLate).toBe(false);
  });

  it('carries the refund time so the receipt can show it', () => {
    expect(toOrderView(order({ status: 'refunded', refundedAt: 99 })).refundedAt).toBe(99);
    expect(toOrderView(order({ refundedAt: null })).refundedAt).toBeNull();
  });

  it('exposes the gateway order number for receipts, once, on the member view', () => {
    const view = toOrderView(order({}));
    expect(view.tradeNo).toBe('T1');
    expect(Object.keys(toAdminOrderRow(order({})))).toContain('tradeNo');
  });
});

describe('a skipped fulfilment is pending review, not delivered (B-15)', () => {
  it('stays pending_review while a permanent grant blocks the purchase', async () => {
    const user = member('member-1');
    const created = await createOrder(
      { user, planId: 'basic', periods: 1, clientIp: '127.0.0.1' },
      Date.now(),
    );
    grantSubscription({ userId: user.id, planId: 'advanced', periodEnd: null }, adminId);
    const result = settleOrder(created.order.id, { source: 'mock', actor: `user:${user.id}` });
    expect(result.fulfilment).toBe('skipped');
    const view = toOrderView(getOrder(created.order.id) as PaymentOrder);
    expect(view).toMatchObject({ status: 'paid', delivery: 'pending_review' });
    expect(listOrders({ userId: user.id, needsAttention: true }).orders).toHaveLength(1);
  });

  it('becomes delivered once an administrator resolves it', async () => {
    const user = member('member-1');
    const created = await createOrder(
      { user, planId: 'basic', periods: 1, clientIp: '127.0.0.1' },
      Date.now(),
    );
    grantSubscription({ userId: user.id, planId: 'advanced', periodEnd: null }, adminId);
    settleOrder(created.order.id, { source: 'mock', actor: `user:${user.id}` });
    updateSubscription(user.id, { resolveOrderId: created.order.id, note: 'handled' }, adminId);
    expect(toOrderView(getOrder(created.order.id) as PaymentOrder).delivery).toBe('delivered');
    execute('UPDATE payment_orders SET fulfilled_at = NULL WHERE id = ?', [created.order.id]);
    expect(toOrderView(getOrder(created.order.id) as PaymentOrder).delivery).toBe('pending_review');
  });
});
