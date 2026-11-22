import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { generateSign } from '@/lib/billing/providers/sign';

/**
 * A loopback ZPay: `POST /mapi.php` creates an order, `GET /api.php?act=order` reports what the
 * test marked as paid. It speaks the protocol of spec 5.8.2 over a real socket, so the provider's
 * real `fetch` path (timeouts, `redirect: 'manual'`, bounded body) is what runs.
 */
export interface ZPayStub {
  baseUrl: string;
  pid: string;
  key: string;
  /** `out_trade_no` -> `{money}` the stub reports as paid. */
  paid: Map<string, string>;
  created: Array<Record<string, string>>;
  /** Answer every request with a 500 while true (gateway outage). */
  down: boolean;
  /** Accept the connection and never answer (a gateway that hangs). */
  hang: boolean;
  stop(): Promise<void>;
}

export const STUB_PID = '1001';
export const STUB_KEY = 'integration-merchant-key-77aa';

async function readForm(request: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

export async function startZPayStub(): Promise<ZPayStub> {
  const stub: ZPayStub = {
    baseUrl: '',
    pid: STUB_PID,
    key: STUB_KEY,
    paid: new Map(),
    created: [],
    down: false,
    hang: false,
    stop: async () => undefined,
  };
  const server: Server = createServer(async (request, response) => {
    if (stub.hang) return;
    if (stub.down) return answer(response, 500, { code: 0 });
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && url.pathname === '/mapi.php') {
      const form = await readForm(request);
      const { sign, sign_type: signType, ...rest } = form;
      void signType;
      if (sign !== generateSign(rest, STUB_KEY))
        return answer(response, 200, { code: 0, msg: 'sign error' });
      stub.created.push(form);
      return answer(response, 200, {
        code: 1,
        trade_no: `ZT-${form.out_trade_no}`,
        payurl: 'https://pay.stub/p',
        qrcode: 'https://pay.stub/q',
        img: 'https://pay.stub/i.png',
      });
    }
    if (request.method === 'GET' && url.pathname === '/api.php') {
      const outTradeNo = url.searchParams.get('out_trade_no') ?? '';
      if (url.searchParams.get('key') !== STUB_KEY)
        return answer(response, 200, { code: 0, msg: '商户密钥错误' });
      const money = stub.paid.get(outTradeNo);
      return answer(
        response,
        200,
        money
          ? { code: 1, status: 1, money, trade_no: `ZT-${outTradeNo}` }
          : { code: 1, status: 0, msg: 'not paid' },
      );
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  stub.baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stub.stop = () => new Promise<void>((done) => server.close(() => done()));
  return stub;
}

/** The signed query string ZPay sends for a paid order. */
export function notifyQuery(
  order: { outTradeNo: string; amountCents: number },
  overrides: Record<string, string> = {},
): string {
  const params: Record<string, string> = {
    pid: STUB_PID,
    trade_no: `ZT-${order.outTradeNo}`,
    out_trade_no: order.outTradeNo,
    type: 'alipay',
    name: 'AragonRouter',
    money: (order.amountCents / 100).toFixed(2),
    trade_status: 'TRADE_SUCCESS',
    ...overrides,
  };
  return new URLSearchParams({
    ...params,
    sign: generateSign(params, STUB_KEY),
    sign_type: 'MD5',
  }).toString();
}
