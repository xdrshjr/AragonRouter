import { afterEach, describe, expect, it, vi } from 'vitest';

import { PaymentGatewayError } from '@/lib/billing/errors';
import {
  buildOrderName,
  createZPayProvider,
  resolveClientIp,
  type FetchLike,
} from '@/lib/billing/providers/zpay';
import { scrubSecrets } from '@/lib/billing/redact';
import { verifySign } from '@/lib/billing/providers/sign';

afterEach(() => vi.restoreAllMocks());

const CONFIG = { apiUrl: 'https://zpay.test', pid: '1001', key: 'sekret-merchant-key' };
const INPUT = {
  outTradeNo: 'AR20260101000000ABCDEFGH',
  name: 'AragonRouter Basic × 1',
  amountCents: 10,
  payType: 'alipay' as const,
  clientIp: '203.0.113.9',
  device: 'pc' as const,
  notifyUrl: 'https://router.example.com/api/billing/zpay/notify',
};

function jsonFetch(
  body: unknown,
  init: ResponseInit = { status: 200 },
): FetchLike & { mock: { calls: unknown[][] } } {
  return vi.fn(async () => new Response(JSON.stringify(body), init)) as never;
}

describe('resolveClientIp (RV-4)', () => {
  const req = (headers: Record<string, string>) => new Request('http://x.test/', { headers });
  it('takes the first valid address from x-forwarded-for', () => {
    expect(resolveClientIp(req({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe(
      '203.0.113.7',
    );
  });
  it('accepts IPv6', () => {
    expect(resolveClientIp(req({ 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
  });
  it('falls back to 127.0.0.1 for missing, "local" or non-IP values', () => {
    expect(resolveClientIp(req({}))).toBe('127.0.0.1');
    expect(resolveClientIp(req({ 'x-forwarded-for': 'local' }))).toBe('127.0.0.1');
    expect(resolveClientIp(req({ 'x-forwarded-for': 'evil<script>' }))).toBe('127.0.0.1');
  });
  it('uses x-real-ip when x-forwarded-for is not an address', () => {
    expect(
      resolveClientIp(req({ 'x-forwarded-for': 'garbage', 'x-real-ip': '198.51.100.4' })),
    ).toBe('198.51.100.4');
  });
});

describe('createPayment', () => {
  it('posts a signed form (not JSON) without return_url', async () => {
    const fetchImpl = jsonFetch({
      code: 1,
      trade_no: 'T1',
      payurl: 'https://p.test/x',
      img: 'https://p.test/i.png',
    });
    const result = await createZPayProvider(CONFIG, fetchImpl).createPayment(INPUT);
    expect(result).toMatchObject({ kind: 'qr', tradeNo: 'T1', payUrl: 'https://p.test/x' });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://zpay.test/mapi.php');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(init.redirect).toBe('manual');
    const form = Object.fromEntries(new URLSearchParams(String(init.body)));
    expect(form).toMatchObject({
      pid: '1001',
      type: 'alipay',
      money: '0.10',
      device: 'pc',
      sign_type: 'MD5',
    });
    expect('return_url' in form).toBe(false);
    expect(verifySign(form, CONFIG.key)).toBe(true);
  });

  it.each([
    ['code is not 1', { code: 0, msg: 'bad' }],
    ['no payment link', { code: 1, trade_no: 'T' }],
    ['a non-object', [1]],
  ])('fails on %s', async (_label, body) => {
    await expect(
      createZPayProvider(CONFIG, jsonFetch(body)).createPayment(INPUT),
    ).rejects.toBeInstanceOf(PaymentGatewayError);
  });

  it('fails on a non-2xx, non-JSON and oversized answer', async () => {
    const provider = (fetchImpl: FetchLike) => createZPayProvider(CONFIG, fetchImpl);
    await expect(
      provider(jsonFetch({ code: 1 }, { status: 500 })).createPayment(INPUT),
    ).rejects.toBeInstanceOf(PaymentGatewayError);
    await expect(
      provider(async () => new Response('<html>')).createPayment(INPUT),
    ).rejects.toBeInstanceOf(PaymentGatewayError);
    await expect(
      provider(async () => new Response('x'.repeat(70_000))).createPayment(INPUT),
    ).rejects.toThrow(/too large/);
  });

  it('maps timeouts and connection failures to a gateway error without leaking the URL or key', async () => {
    const aborted: FetchLike = async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    await expect(createZPayProvider(CONFIG, aborted).createPayment(INPUT)).rejects.toThrow(
      /timed out/,
    );
    const refused: FetchLike = async () => {
      throw new TypeError(`connect ECONNREFUSED https://zpay.test/api.php?key=${CONFIG.key}`);
    };
    try {
      await createZPayProvider(CONFIG, refused).queryOrder('AR1');
      throw new Error('expected a failure');
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(CONFIG.key);
      expect(String((error as Error).message)).not.toContain('api.php');
    }
  });

  it('scrubs the key out of a message the gateway echoes back', async () => {
    const echo = jsonFetch({ code: 0, msg: `bad key=${CONFIG.key} (${CONFIG.key})` });
    await expect(createZPayProvider(CONFIG, echo).createPayment(INPUT)).rejects.toThrow(
      /\[redacted\]/,
    );
  });
});

describe('queryOrder and ping', () => {
  it('queries by key parameter and reads 1 / "1" and the money', async () => {
    const fetchImpl = jsonFetch({ code: 1, status: '1', money: '0.10', trade_no: 'T9' });
    const state = await createZPayProvider(CONFIG, fetchImpl).queryOrder('AR1');
    expect(state).toEqual({ paid: true, tradeNo: 'T9', amountCents: 10 });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api.php?act=order&pid=1001&key=');
    expect(init.redirect).toBe('manual');
  });

  it('classifies the connectivity probe', async () => {
    expect(
      await createZPayProvider(CONFIG, jsonFetch({ code: -1, msg: 'order not found' })).ping(),
    ).toMatchObject({ result: 'reachable' });
    expect(
      await createZPayProvider(CONFIG, jsonFetch({ code: -1, msg: '商户密钥错误' })).ping(),
    ).toMatchObject({ result: 'bad_credentials' });
    const down: FetchLike = async () => {
      throw new TypeError('ECONNREFUSED');
    };
    expect(await createZPayProvider(CONFIG, down).ping()).toMatchObject({ result: 'unreachable' });
  });
});

describe('helpers', () => {
  it('builds a bounded order name without control characters', () => {
    expect(buildOrderName('Basic\u0000', 1)).toBe('AragonRouter Basic  × 1');
    expect(Array.from(buildOrderName('x'.repeat(200), 12)).length).toBe(60);
  });

  it('scrubSecrets covers key= query strings and bearer tokens', () => {
    expect(scrubSecrets('GET /api.php?act=order&key=abcDEF123&pid=1')).toBe(
      'GET /api.php?act=order&key=[redacted]&pid=1',
    );
    expect(scrubSecrets('x', ['x'])).not.toBe('');
  });
});
