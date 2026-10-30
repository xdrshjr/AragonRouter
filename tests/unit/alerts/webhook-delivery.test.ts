import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PAYLOAD_MAX_BYTES,
  createGuardedLookup,
  deliverWebhook,
  encodePayload,
  nodeTransport,
  signPayload,
  type TransportRequest,
  type WebhookPayload,
} from '@/lib/alerts/webhook-delivery';

const SECRET = 'whsec-test-secret-value';
const NOW = 1_700_000_000_000;
const PAYLOAD: WebhookPayload = {
  id: 'evt_1',
  event: 'pool.low',
  createdAt: new Date(NOW).toISOString(),
  provider: { id: 'p1', name: 'Anthropic main' },
  pool: { enabled: 40, usable: 7, level: 'low' },
  text: '[AragonRouter] Anthropic main pool is low: 7 of 40 keys usable.',
};
const TARGET = { url: 'https://hooks.example.com/alerts', secret: SECRET };

/** Independent verifier: the receiver-side check a customer would write. */
function verifySignature(header: string, body: string): boolean {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const expected = createHmac('sha256', SECRET).update(`${match[1]}.${body}`).digest('hex');
  return expected === match[2];
}

const okTransport = () => {
  const seen: TransportRequest[] = [];
  const transport = vi.fn(async (request: TransportRequest) => {
    seen.push(request);
    return { status: 204 };
  });
  return { transport, seen };
};

describe('deliverWebhook: request shape', () => {
  it('posts signed JSON that an independent verifier accepts', async () => {
    const { transport, seen } = okTransport();
    const result = await deliverWebhook(TARGET, PAYLOAD, { transport, now: NOW });
    expect(result).toEqual({ ok: true, status: 204, reason: null });
    const request = seen[0] as TransportRequest;
    expect(request.headers['content-type']).toBe('application/json');
    expect(request.headers['user-agent']).toBe('AragonRouter-Alerts/1');
    expect(request.headers['x-aragon-signature']).toBe(signPayload(SECRET, request.body, NOW));
    expect(verifySignature(request.headers['x-aragon-signature'] as string, request.body)).toBe(true);
    expect(JSON.parse(request.body)).toMatchObject({ event: 'pool.low', id: 'evt_1' });
    expect(request.timeoutMs).toBe(5000);
  });

  it('keeps the payload within 4 KiB by shortening the text, and never carries a secret', () => {
    const body = encodePayload({ ...PAYLOAD, text: 'x'.repeat(10_000) });
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(PAYLOAD_MAX_BYTES);
    expect(body).not.toContain(SECRET);
  });
});

describe('deliverWebhook: outcomes', () => {
  it.each([
    [500, 'http_500'],
    [404, 'http_404'],
    [301, 'redirect_not_followed'],
    [302, 'redirect_not_followed'],
  ])('treats status %i as a failure (%s) and follows nothing', async (status, reason) => {
    const transport = vi.fn(async () => ({ status }));
    const result = await deliverWebhook(TARGET, PAYLOAD, { transport });
    expect(result).toEqual({ ok: false, status, reason });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('maps a thrown timeout and network error to short reasons without the URL', async () => {
    const timeout = await deliverWebhook(TARGET, PAYLOAD, {
      transport: async () => {
        throw new Error('timeout');
      },
    });
    expect(timeout.reason).toBe('timeout');
    const reset = await deliverWebhook(TARGET, PAYLOAD, {
      transport: async () => {
        throw Object.assign(new Error(`connect ECONNREFUSED ${TARGET.url}`), { code: 'ECONNREFUSED' });
      },
    });
    expect(reset.reason).toBe('network_error:ECONNREFUSED');
    expect(JSON.stringify(reset)).not.toContain('hooks.example.com');
  });
});

describe('deliverWebhook: address policy', () => {
  it.each([
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://0x7f.1/',
    'https://2130706433/',
    'https://169.254.169.254/latest',
    'http://hooks.example.com/',
  ])('never calls the transport for %s', async (url) => {
    const { transport } = okTransport();
    const result = await deliverWebhook({ url, secret: SECRET }, PAYLOAD, {
      transport,
      allowPrivate: false,
    });
    expect(result.ok).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it('allow-private opens http and loopback but never the metadata address', async () => {
    const { transport } = okTransport();
    const loopback = await deliverWebhook({ url: 'http://127.0.0.1:9/h', secret: SECRET }, PAYLOAD, {
      transport,
      allowPrivate: true,
    });
    expect(loopback.ok).toBe(true);
    const metadata = await deliverWebhook({ url: 'http://169.254.169.254/', secret: SECRET }, PAYLOAD, {
      transport,
      allowPrivate: true,
    });
    expect(metadata.ok).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('createGuardedLookup', () => {
  type Addr = { address: string; family: number };
  const resolverFor = (addresses: Addr[]) =>
    ((_host: string, _options: unknown, callback: (error: null, found: Addr[]) => void) =>
      callback(null, addresses)) as never;

  function run(addresses: Addr[], options: unknown, allowPrivate = false) {
    const lookup = createGuardedLookup(allowPrivate, resolverFor(addresses));
    return new Promise<unknown[]>((resolve) => {
      (lookup as unknown as (h: string, o: unknown, cb: (...args: unknown[]) => void) => void)(
        'hooks.example.com',
        options,
        (...args) => resolve(args),
      );
    });
  }

  it('answers the all:true shape (what autoSelectFamily uses) with every address', async () => {
    const good = [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    const [error, addresses] = await run(good, { all: true });
    expect(error).toBeNull();
    expect(addresses).toEqual(good);
  });

  it('answers the single-address shape with address and family', async () => {
    const [error, address, family] = await run([{ address: '93.184.216.34', family: 4 }], {});
    expect([error, address, family]).toEqual([null, '93.184.216.34', 4]);
    const [, , numericFamily] = await run([{ address: '93.184.216.34', family: 4 }], 4);
    expect(numericFamily).toBe(4);
  });

  it('fails the whole lookup when ANY answer is forbidden, in both shapes', async () => {
    const mixed = [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ];
    for (const options of [{ all: true }, {}]) {
      const [error] = await run(mixed, options);
      expect((error as Error).message).toBe('blocked_address');
    }
  });

  it('honours allowPrivate for loopback but not for link-local', async () => {
    const [okError] = await run([{ address: '127.0.0.1', family: 4 }], { all: true }, true);
    expect(okError).toBeNull();
    const [badError] = await run([{ address: 'fe80::1', family: 6 }], { all: true }, true);
    expect((badError as Error).message).toBe('blocked_address');
  });

  it('refuses an empty answer', async () => {
    const [error] = await run([], { all: true });
    expect(error).toBeInstanceOf(Error);
  });
});

describe('nodeTransport against a real loopback receiver', () => {
  let server: http.Server | null = null;
  afterEach(async () => {
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
    server = null;
  });

  async function listen(handler: http.RequestListener): Promise<URL> {
    server = http.createServer(handler);
    await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
    return new URL(`http://127.0.0.1:${(server?.address() as AddressInfo).port}/hook`);
  }

  it('delivers the signed body and reports the status', async () => {
    let received = '';
    let signature = '';
    const url = await listen((request, response) => {
      signature = String(request.headers['x-aragon-signature']);
      request.on('data', (chunk) => (received += chunk));
      request.on('end', () => response.writeHead(200).end('ok'));
    });
    const result = await deliverWebhook({ url: url.toString(), secret: SECRET }, PAYLOAD, {
      allowPrivate: true,
    });
    expect(result).toEqual({ ok: true, status: 200, reason: null });
    expect(verifySignature(signature, received)).toBe(true);
  });

  it('does not follow a redirect to another address', async () => {
    let followed = false;
    const url = await listen((request, response) => {
      if (request.url === '/hook') response.writeHead(302, { location: '/other' }).end();
      else {
        followed = true;
        response.writeHead(200).end();
      }
    });
    const result = await deliverWebhook({ url: url.toString(), secret: SECRET }, PAYLOAD, {
      allowPrivate: true,
    });
    expect(result).toMatchObject({ ok: false, status: 302, reason: 'redirect_not_followed' });
    expect(followed).toBe(false);
  });

  it('stops reading an oversized answer and still reports the status', async () => {
    const url = await listen((_request, response) => {
      response.writeHead(200);
      response.write('a'.repeat(64 * 1024));
      setTimeout(() => response.end(), 50);
    });
    const result = await deliverWebhook({ url: url.toString(), secret: SECRET }, PAYLOAD, {
      allowPrivate: true,
    });
    expect(result.status).toBe(200);
  });

  it('times out on a receiver that never answers', async () => {
    const url = await listen(() => undefined);
    const outcome = await nodeTransport({
      url,
      headers: {},
      body: '{}',
      timeoutMs: 150,
      lookup: ((_h: string, _o: unknown, cb: (...a: unknown[]) => void) =>
        cb(null, '127.0.0.1', 4)) as never,
    }).then(
      () => 'resolved',
      (error: Error) => error.message,
    );
    expect(outcome).toBe('timeout');
  });
});
