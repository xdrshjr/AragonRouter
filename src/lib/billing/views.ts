import { getUserById } from '@/lib/users';
import type { PaymentOrder } from './types';

/** Wire shapes of orders (spec 7.2 `OrderView`, 7.3 `AdminOrderRow`). Amounts are cents. */

export interface OrderView {
  id: string;
  outTradeNo: string;
  planId: string;
  planName: { zh: string; en: string };
  periods: number;
  action: PaymentOrder['action'];
  amountCents: number;
  listCents: number;
  creditCents: number;
  provider: PaymentOrder['provider'];
  payType: PaymentOrder['payType'];
  status: PaymentOrder['status'];
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
  failureReason: string | null;
}

export interface AdminOrderRow extends OrderView {
  userId: string;
  username: string;
  tradeNo: string | null;
  needsAttention: boolean;
  notifiedAt: number | null;
  fulfilledAt: number | null;
}

/** A paid order the fulfilment skipped (spec 5.3.1) and nobody has resolved yet. */
export function needsAttention(order: PaymentOrder): boolean {
  return order.status === 'paid' && order.fulfilledAt === null;
}

export function toOrderView(order: PaymentOrder): OrderView {
  return {
    id: order.id,
    outTradeNo: order.outTradeNo,
    planId: order.planId,
    planName: { zh: order.snapshot.planNameZh, en: order.snapshot.planNameEn },
    periods: order.periods,
    action: order.action,
    amountCents: order.amountCents,
    listCents: order.listCents,
    creditCents: order.creditCents,
    provider: order.provider,
    payType: order.payType,
    status: order.status,
    createdAt: order.createdAt,
    expiresAt: order.expiresAt,
    paidAt: order.paidAt,
    failureReason: order.failureReason,
  };
}

export function toAdminOrderRow(order: PaymentOrder): AdminOrderRow {
  return {
    ...toOrderView(order),
    userId: order.userId,
    username: getUserById(order.userId)?.username ?? order.usernameSnapshot,
    tradeNo: order.tradeNo,
    needsAttention: needsAttention(order),
    notifiedAt: order.notifiedAt,
    fulfilledAt: order.fulfilledAt,
  };
}

/** What the payer needs to complete a still-open order. */
export function toPayInstruction(
  order: PaymentOrder,
): { kind: 'mock' } | { kind: 'qr'; qrCodeUrl?: string; imgUrl?: string; payUrl?: string } {
  if (order.provider === 'mock') return { kind: 'mock' };
  return {
    kind: 'qr',
    qrCodeUrl: order.qrCodeUrl ?? undefined,
    imgUrl: order.imgUrl ?? undefined,
    payUrl: order.payUrl ?? undefined,
  };
}
