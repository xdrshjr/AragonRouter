import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * ZPay (EPay protocol) MD5 signing (spec 5.8.2).
 *
 * 1. drop `sign`, `sign_type` and empty values; 2. sort keys by ASCII; 3. join `k=v` with `&`
 * (values are NOT url-encoded); 4. append the merchant key directly; 5. MD5, lowercase hex.
 */
export function buildSignBase(params: Record<string, unknown>): string {
  return Object.keys(params)
    .filter((name) => {
      if (name === 'sign' || name === 'sign_type') return false;
      const value = params[name];
      return value !== undefined && value !== null && value !== '';
    })
    .sort()
    .map((name) => `${name}=${String(params[name])}`)
    .join('&');
}

/** The 32-char lowercase hex signature of `params` under `key`. */
export function generateSign(params: Record<string, unknown>, key: string): string {
  return createHash('md5')
    .update(`${buildSignBase(params)}${key}`, 'utf8')
    .digest('hex');
}

/** Constant-time, case-insensitive check of `params.sign` (B-5: must run before any DB access). */
export function verifySign(params: Record<string, unknown>, key: string): boolean {
  const presented = params.sign;
  if (typeof presented !== 'string' || presented.length !== 32) return false;
  const expected = Buffer.from(generateSign(params, key), 'utf8');
  const actual = Buffer.from(presented.toLowerCase(), 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
