import { OrderStateError } from './errors';
import { readBillingConfig } from './config';
import { expireOrder, failOrder, getOrder } from './orders';
import { settleOrder } from './settle';
import type { PaymentOrder } from './types';

/**
 * The simulated cashier's answer (spec 5.8.1, B-3). Only a `mock` order can be completed here,
 * and only while the payment mode is still `mock`; a ZPay order can never be paid by clicking.
 *
 * @throws BillingError `not_a_mock_order`, `mock_mode_off`, `order_not_pending` (all 409).
 */
export function completeMockOrder(
  order: PaymentOrder,
  outcome: 'success' | 'fail',
  now: number = Date.now(),
): PaymentOrder {
  if (order.provider !== 'mock') {
    throw new OrderStateError('not_a_mock_order', 'only simulated orders can be paid here');
  }
  if (readBillingConfig().paymentMode !== 'mock') {
    throw new OrderStateError('mock_mode_off', 'simulated payment is switched off');
  }
  if (order.status !== 'pending') {
    throw new OrderStateError('order_not_pending', 'the order is no longer pending');
  }
  if (order.expiresAt <= now) {
    expireOrder(order.id, now);
    throw new OrderStateError('order_not_pending', 'the order has expired');
  }
  if (outcome === 'fail') {
    failOrder(order.id, 'simulated payment failure', now);
  } else {
    settleOrder(order.id, { source: 'mock', actor: `user:${order.userId}` }, now);
  }
  return getOrder(order.id) as PaymentOrder;
}
