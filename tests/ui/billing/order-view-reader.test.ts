/**
 * The member order reader (spec 15.3 W2-3): the new delivery fields are read as sent and an
 * older server that omits them degrades to harmless defaults instead of breaking the page.
 */

import { describe, expect, it } from 'vitest';
import { readOrderView } from '@/components/console/api/billing-shapes';

const MINIMAL = { id: 'o1', outTradeNo: 'AR1', status: 'paid' };

describe('readOrderView delivery fields', () => {
  it('reads tradeNo, delivery and paidLate as sent', () => {
    const order = readOrderView({
      ...MINIMAL,
      tradeNo: 'ZT1',
      delivery: 'pending_review',
      paidLate: true,
    });
    expect(order).toMatchObject({ tradeNo: 'ZT1', delivery: 'pending_review', paidLate: true });
  });

  it('falls back for a response from an older server', () => {
    expect(readOrderView(MINIMAL)).toMatchObject({
      tradeNo: null,
      delivery: 'not_applicable',
      paidLate: false,
    });
  });

  it('ignores a delivery state it does not know', () => {
    expect(readOrderView({ ...MINIMAL, delivery: 'shipped' }).delivery).toBe('not_applicable');
  });
});
