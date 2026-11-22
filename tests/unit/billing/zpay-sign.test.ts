import { describe, expect, it } from 'vitest';

import { buildSignBase, generateSign, verifySign } from '@/lib/billing/providers/sign';

const VECTOR = {
  money: '0.10',
  name: 'Test Package',
  notify_url: 'https://example.com/notify',
  out_trade_no: 'PAY20260101120000123456',
  pid: 'TEST_PID',
  type: 'alipay',
  sign: 'x',
  sign_type: 'MD5',
  empty: '',
};

describe('ZPay MD5 signing', () => {
  it('matches the fixed test vector from the design', () => {
    expect(generateSign(VECTOR, 'TEST_KEY')).toBe('177c92cb30cabf260c9a49ad69cbe62c');
  });

  it('drops sign, sign_type and empty values and sorts keys', () => {
    expect(
      buildSignBase({ b: '2', a: '1', sign: 'z', sign_type: 'MD5', c: '', d: null, e: undefined }),
    ).toBe('a=1&b=2');
  });

  it('is independent of the input order', () => {
    const shuffled = Object.fromEntries(Object.entries(VECTOR).reverse());
    expect(generateSign(shuffled, 'TEST_KEY')).toBe(generateSign(VECTOR, 'TEST_KEY'));
  });

  it('does not url-encode values (Unicode stays as is)', () => {
    expect(buildSignBase({ name: '高级版 × 1' })).toBe('name=高级版 × 1');
    expect(generateSign({ name: '高级版 × 1' }, 'K')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('verifies case-insensitively and rejects tampering', () => {
    const sign = generateSign(VECTOR, 'TEST_KEY');
    expect(verifySign({ ...VECTOR, sign }, 'TEST_KEY')).toBe(true);
    expect(verifySign({ ...VECTOR, sign: sign.toUpperCase() }, 'TEST_KEY')).toBe(true);
    expect(verifySign({ ...VECTOR, sign, money: '0.11' }, 'TEST_KEY')).toBe(false);
    expect(verifySign({ ...VECTOR, sign }, 'OTHER_KEY')).toBe(false);
  });

  it('rejects a missing, short or non-string signature without throwing', () => {
    expect(verifySign({ ...VECTOR, sign: undefined }, 'TEST_KEY')).toBe(false);
    expect(verifySign({ ...VECTOR, sign: 'abc' }, 'TEST_KEY')).toBe(false);
    expect(verifySign({ ...VECTOR, sign: 12345 }, 'TEST_KEY')).toBe(false);
  });
});
