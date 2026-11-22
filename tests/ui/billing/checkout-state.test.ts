/**
 * The checkout dialog's state machine: confirm -> pay -> result, what each step may do, and how
 * a settled order maps onto a result. Pure reducer, no DOM.
 */

import { describe, expect, it } from 'vitest';
import {
  INITIAL_CHECKOUT,
  PERIOD_CHOICES,
  canSubmitCheckout,
  checkoutReducer,
  effectivePayType,
  isValidPeriods,
  keepsOrderOnClose,
  outcomeOfOrder,
  type CheckoutEvent,
  type CheckoutState,
} from '@/components/console/billing/checkout-state';
import type { Quote } from '@/components/console/api';
import { orderView, subscriptionState } from './support/fixtures';

function run(events: readonly CheckoutEvent[], from: CheckoutState = INITIAL_CHECKOUT): CheckoutState {
  return events.reduce(checkoutReducer, from);
}

const QUOTE: Quote = {
  planId: 'advanced',
  periods: 1,
  action: 'new',
  listCents: 20,
  creditCents: 0,
  payableCents: 20,
  newPeriodEnd: 1_800_000_000_000,
};

const CONFIRMING: CheckoutState = run([{ type: 'open', planId: 'advanced' }]);

describe('opening', () => {
  it('starts on the confirm step with one period and no quote', () => {
    expect(CONFIRMING).toMatchObject({
      step: 'confirm',
      planId: 'advanced',
      periods: 1,
      quote: { status: 'idle' },
      order: null,
      busy: false,
    });
  });

  it('takes a valid number of periods from the grid and ignores a nonsense one', () => {
    expect(run([{ type: 'open', planId: 'basic', periods: 6 }]).periods).toBe(6);
    expect(run([{ type: 'open', planId: 'basic', periods: 5 }]).periods).toBe(1);
  });

  it('offers exactly 1, 3, 6 and 12 periods', () => {
    expect(PERIOD_CHOICES).toEqual([1, 3, 6, 12]);
    expect([0, 2, 13].map(isValidPeriods)).toEqual([false, false, false]);
  });
});

describe('the confirm step', () => {
  it('cannot submit before a quote is ready, nor while busy', () => {
    expect(canSubmitCheckout(CONFIRMING)).toBe(false);
    const loading = run([{ type: 'quoteLoading' }], CONFIRMING);
    expect(canSubmitCheckout(loading)).toBe(false);
    const ready = run([{ type: 'quoteReady', quote: QUOTE }], CONFIRMING);
    expect(canSubmitCheckout(ready)).toBe(true);
    expect(canSubmitCheckout(run([{ type: 'actionStarted' }], ready))).toBe(false);
  });

  it('forgets the quote when the number of periods changes, so a stale price is never paid', () => {
    const ready = run([{ type: 'quoteReady', quote: QUOTE }], CONFIRMING);
    const changed = run([{ type: 'setPeriods', periods: 3 }], ready);
    expect(changed.periods).toBe(3);
    expect(changed.quote).toEqual({ status: 'idle' });
    expect(run([{ type: 'setPeriods', periods: 7 }], ready)).toBe(ready);
  });

  it('keeps a failed quote as a message and allows no submit', () => {
    const failed = run([{ type: 'quoteFailed', message: 'no downgrade' }], CONFIRMING);
    expect(failed.quote).toEqual({ status: 'error', message: 'no downgrade' });
    expect(canSubmitCheckout(failed)).toBe(false);
  });

  it('clears a previous failure when the next action starts, and records a new one', () => {
    const failed = run([{ type: 'actionStarted' }, { type: 'actionFailed', message: 'boom' }], CONFIRMING);
    expect(failed).toMatchObject({ busy: false, error: 'boom' });
    expect(run([{ type: 'actionStarted' }], failed)).toMatchObject({ busy: true, error: null });
  });

  it('prefers the channel the administrator still offers', () => {
    expect(effectivePayType('wxpay', ['alipay', 'wxpay'])).toBe('wxpay');
    expect(effectivePayType('alipay', ['wxpay'])).toBe('wxpay');
    expect(effectivePayType('alipay', [])).toBe('alipay');
  });
});

describe('the pay step', () => {
  const created = run(
    [{ type: 'orderCreated', order: orderView(), pay: { kind: 'mock' } }],
    CONFIRMING,
  );

  it('moves to pay with the order and its instruction', () => {
    expect(created).toMatchObject({ step: 'pay', busy: false, error: null });
    expect(created.order?.id).toBe('order-1');
    expect(created.pay).toEqual({ kind: 'mock' });
  });

  it('ignores an order that arrives when the dialog is not on the confirm step', () => {
    expect(run([{ type: 'orderCreated', order: orderView({ id: 'x' }), pay: { kind: 'mock' } }], created)).toBe(
      created,
    );
  });

  it('stays on the pay step while the order is still pending (a poll that found nothing new)', () => {
    const polled = run([{ type: 'orderSettled', order: orderView(), subscription: null }], created);
    expect(polled.step).toBe('pay');
  });

  it('keeps the order when the dialog is closed mid-payment, and only then', () => {
    expect(keepsOrderOnClose(created)).toBe(true);
    expect(keepsOrderOnClose(CONFIRMING)).toBe(false);
    const paid = run(
      [{ type: 'orderSettled', order: orderView({ status: 'paid' }), subscription: null }],
      created,
    );
    expect(keepsOrderOnClose(paid)).toBe(false);
  });

  it('resumes an order that is still waiting for money straight on the pay step', () => {
    const resumed = run([{ type: 'resume', order: orderView({ periods: 3 }), pay: { kind: 'mock' } }]);
    expect(resumed).toMatchObject({ step: 'pay', planId: 'advanced', periods: 3 });
  });
});

describe('the result step', () => {
  const created = run(
    [{ type: 'orderCreated', order: orderView(), pay: { kind: 'mock' } }],
    CONFIRMING,
  );

  it('maps every settled status to one outcome', () => {
    const of = (patch: Parameters<typeof orderView>[0]) => outcomeOfOrder(orderView(patch));
    expect(of({ status: 'pending' })).toBeNull();
    expect(of({ status: 'paid', delivery: 'delivered' })).toBe('success');
    expect(of({ status: 'failed' })).toBe('failed');
    expect(of({ status: 'cancelled' })).toBe('cancelled');
    expect(of({ status: 'expired' })).toBe('expired');
    expect(of({ status: 'refunded' })).toBe('failed');
  });

  it('never calls a paid but undelivered order a success (B-15)', () => {
    expect(outcomeOfOrder(orderView({ status: 'paid', delivery: 'pending_review' }))).toBe(
      'received',
    );
    // An older server that sends no delivery state keeps the legacy reading.
    expect(outcomeOfOrder(orderView({ status: 'paid', delivery: 'not_applicable' }))).toBe(
      'success',
    );
  });

  it('shows received, not success, when a polled / mock-pay order was skipped', () => {
    const held = orderView({ status: 'paid', delivery: 'pending_review' });
    const done = run([{ type: 'orderSettled', order: held, subscription: null }], created);
    expect(done).toMatchObject({ step: 'result', outcome: 'received', busy: false });
  });

  it('shows received when a resumed order turns out paid but undelivered', () => {
    const held = orderView({ status: 'paid', delivery: 'pending_review' });
    const resumed = run([{ type: 'resume', order: held, pay: null, subscription: null }]);
    expect(resumed).toMatchObject({ step: 'result', outcome: 'received', order: held });
  });

  it('shows success when a resumed order was delivered, and failure states likewise', () => {
    const paid = orderView({ status: 'paid', delivery: 'delivered' });
    const subscription = subscriptionState();
    const resumed = run([{ type: 'resume', order: paid, pay: null, subscription }]);
    expect(resumed).toMatchObject({ step: 'result', outcome: 'success' });
    expect(resumed.subscription).toBe(subscription);
    const expired = run([{ type: 'resume', order: orderView({ status: 'expired' }), pay: null }]);
    expect(expired).toMatchObject({ step: 'result', outcome: 'expired' });
  });

  it('shows success with the subscription the payment created', () => {
    const subscription = subscriptionState();
    const done = run(
      [{ type: 'orderSettled', order: orderView({ status: 'paid' }), subscription }],
      created,
    );
    expect(done).toMatchObject({ step: 'result', outcome: 'success', busy: false });
    expect(done.subscription).toBe(subscription);
  });

  it('shows a failed, cancelled and expired order as the dialog result', () => {
    for (const status of ['failed', 'cancelled', 'expired'] as const) {
      const done = run([{ type: 'orderSettled', order: orderView({ status }), subscription: null }], created);
      expect(done).toMatchObject({ step: 'result', outcome: status });
    }
  });

  it('ignores a settled order while the dialog is still confirming (a stale poll)', () => {
    const stale = run(
      [{ type: 'orderSettled', order: orderView({ status: 'paid' }), subscription: null }],
      CONFIRMING,
    );
    expect(stale).toBe(CONFIRMING);
  });

  it('resets everything on close, so the next purchase starts clean', () => {
    const done = run([{ type: 'orderSettled', order: orderView({ status: 'paid' }), subscription: null }], created);
    expect(run([{ type: 'close' }], done)).toEqual(INITIAL_CHECKOUT);
  });
});
