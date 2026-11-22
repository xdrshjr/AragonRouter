import type { OrderView } from '@/components/console/api';

/**
 * What a receipt may show, decided from the order alone (spec 15.3 W2-7). A simulated order is
 * never a transaction record: it always carries the mark and the watermark. Rows without data
 * (a mock order has no gateway reference) are left out instead of printing an empty line.
 */
export interface ReceiptView {
  /** Simulated payment: badge on top and a diagonal watermark across the page. */
  isMock: boolean;
  isRefunded: boolean;
  /** `null` = no gateway reference, so no such row. */
  tradeNo: string | null;
  /** Credit is only worth a row when an upgrade actually deducted something. */
  showCredit: boolean;
}

export function receiptViewOf(order: OrderView): ReceiptView {
  const tradeNo = order.tradeNo !== null && order.tradeNo.length > 0 ? order.tradeNo : null;
  return {
    isMock: order.provider === 'mock',
    isRefunded: order.status === 'refunded',
    tradeNo: order.provider === 'mock' ? null : tradeNo,
    showCredit: order.creditCents > 0,
  };
}
