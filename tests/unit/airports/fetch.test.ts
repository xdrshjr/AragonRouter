import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { isBlockedAddress } from '@/lib/alerts/ip-guard';
import { createGuardedLookup } from '@/lib/alerts/webhook-delivery';
import {
  SUBSCRIPTION_URL_MAX_LENGTH,
  SubscriptionFetchError,
  assertSubscriptionUrl,
  fetchSubscription,
  nodeSubscriptionTransport,
  parseSubscriptionUserInfo,
  redactSubscriptionUrl,
  type SubscriptionTransport,
  type TransportGuard,
} from '@/lib/egress/subscribe/fetch';

/**
 * The SSRF guard on subscription fetching, in two stages.
 *
 * Stage 1 vets URL *literals* only; stage 2 is the guarded `lookup`, which vets the very
 * addresses the socket will use. The split is not cosmetic: `isBlockedAddress()` answers
 * `true` for anything that is not an IP literal (fail-closed), so calling it on a *domain*
 * would reject every real subscription - the P0 regression this suite pins down.
 *
 * Everything network-shaped here is loopback only: a local `node:http` stub answers the
 * body-size, timeout and redirect cases, so nothing leaves the machine.
 */

const servers: Server[] = [];

async function startStub(): Promise<{ port: number; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    const url = request.url ?? '/';
    hits.push(url);
    if (url.startsWith('/big')) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('x'.repeat(4_096));
      return;
    }
    if (url.startsWith('/redirect')) {
      response.writeHead(302, { location: 'https://elsewhere.example.invalid/x?token=fake-token' });
      response.end();
      return;
    }
    if (url.startsWith('/slow')) {
      // Never answers: the transport's own timeout has to end the request.
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('socks5://u:p@h.example.invalid:1080#A\n');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { port: address.port, hits };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    ),
  );
});

function guardFor(port: number, overrides: Partial<TransportGuard> = {}): TransportGuard {
  return {
    url: new URL(`http://127.0.0.1:${port}/sub?token=fake-token`),
    allowPrivate: true,
    lookup: createGuardedLookup(true),
    maxBytes: 1_048_576,
    timeoutMs: 2_000,
    ...overrides,
  };
}

describe('assertSubscriptionUrl stage 1', () => {
  it('rejects every literal address family the guard knows about', () => {
    const blocked = [
      'https://127.0.0.1/sub',
      'https://169.254.1.1/sub',
      'https://[::1]/sub',
      'https://[fe80::1]/sub',
      'https://[::ffff:127.0.0.1]/sub',
      'https://[64:ff9b::7f00:1]/sub',
      'https://10.1.2.3/sub',
      'https://192.168.0.1/sub',
    ];
    for (const candidate of blocked) {
      expect(() => assertSubscriptionUrl(candidate, false), candidate).toThrow(
        SubscriptionFetchError,
      );
      expect(() => assertSubscriptionUrl(candidate, false), candidate).toThrow(
        'subscription URL points at a blocked address',
      );
    }
  });

  it('never rejects a domain, which is the whole point of the two-stage split', () => {
    // The guard fails closed on non-literals: this *is* the trap, asserted on purpose.
    expect(isBlockedAddress('sub.example.invalid')).toBe(true);
    // Stage 1 therefore only vets literals, so a real subscription URL passes.
    const url = assertSubscriptionUrl('https://sub.example.invalid/api/v1/client?token=fake', false);
    expect(url.hostname).toBe('sub.example.invalid');
    expect(url.protocol).toBe('https:');
  });

  it('allows a private literal only with AIRPORT_ALLOW_PRIVATE, and link-local never', () => {
    expect(assertSubscriptionUrl('https://127.0.0.1/sub', true).hostname).toBe('127.0.0.1');
    expect(() => assertSubscriptionUrl('https://169.254.1.1/sub', true)).toThrow(
      'subscription URL points at a blocked address',
    );
    expect(() => assertSubscriptionUrl('https://[::1]/sub', true)).not.toThrow();
  });

  it('insists on https, a bare URL and no fragment', () => {
    expect(() => assertSubscriptionUrl('http://sub.example.invalid/x', false)).toThrow(
      'subscription URL must use https',
    );
    expect(() => assertSubscriptionUrl('http://sub.example.invalid/x', true)).not.toThrow();
    expect(() => assertSubscriptionUrl('sub.example.invalid/x', false)).toThrow(
      'subscription URL is not a valid absolute URL',
    );
    expect(() => assertSubscriptionUrl('  ', false)).toThrow('subscription URL is required');
    expect(() => assertSubscriptionUrl(`https://h.example.invalid/${'x'.repeat(SUBSCRIPTION_URL_MAX_LENGTH)}`, false)).toThrow(
      /at most 2048 characters/,
    );
    expect(() => assertSubscriptionUrl('https://user:pass@h.example.invalid/x', false)).toThrow(
      'subscription URL must not embed a username or password',
    );
    expect(() => assertSubscriptionUrl('https://h.example.invalid/x#frag', false)).toThrow(
      'subscription URL must not carry a fragment',
    );
  });
});

describe('createGuardedLookup stage 2', () => {
  function resolveWith(addresses: Array<{ address: string; family: number }>) {
    const lookup = createGuardedLookup(false, (_hostname, _options, callback) => {
      callback(null, addresses);
    });
    return (options: { all?: boolean } | number = { all: true }) =>
      new Promise<{ error: NodeJS.ErrnoException | null; address: unknown }>((resolve) => {
        (lookup as unknown as (
          host: string,
          options: unknown,
          callback: (error: NodeJS.ErrnoException | null, address: unknown, family?: number) => void,
        ) => void)('sub.example.invalid', options, (error, address) =>
          resolve({ error, address }),
        );
      });
  }

  it('fails the connect when the resolver answers a private address', async () => {
    const { error, address } = await resolveWith([{ address: '10.0.0.5', family: 4 }])({ all: true });
    expect(error?.code).toBe('EBLOCKED');
    expect(error?.message).toBe('blocked_address');
    expect(address).toBe('');
  });

  it('fails the connect when ANY answer is forbidden, not just the first', async () => {
    const { error } = await resolveWith([
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ])({ all: true });
    expect(error?.code).toBe('EBLOCKED');
  });

  it('lets a public answer through in both callback shapes', async () => {
    const all = await resolveWith([{ address: '93.184.216.34', family: 4 }])({ all: true });
    expect(all.error).toBeNull();
    expect(all.address).toEqual([{ address: '93.184.216.34', family: 4 }]);

    const single = await resolveWith([{ address: '93.184.216.34', family: 4 }])(4);
    expect(single.error).toBeNull();
    expect(single.address).toBe('93.184.216.34');
  });

  it('fails closed when the resolver answers nothing', async () => {
    const { error } = await resolveWith([])({ all: true });
    expect(error?.code).toBe('EBLOCKED');
  });

  it('propagates a resolver error unchanged', async () => {
    const lookup = createGuardedLookup(false, (_hostname, _options, callback) => {
      callback(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), []);
    });
    const error = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      (lookup as unknown as (
        host: string,
        options: unknown,
        callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void,
      ) => void)('nope.invalid', 4, (failure) => resolve(failure));
    });
    expect(error?.code).toBe('ENOTFOUND');
  });
});

describe('nodeSubscriptionTransport limits', () => {
  it('aborts a body that exceeds the byte budget', async () => {
    const { port } = await startStub();
    const guard = guardFor(port, {
      url: new URL(`http://127.0.0.1:${port}/big?token=fake-token`),
      maxBytes: 16,
    });
    await expect(nodeSubscriptionTransport(guard.url.toString(), guard)).rejects.toThrow(
      'subscription body exceeds 16 bytes',
    );
  });

  it('aborts a request that never answers', async () => {
    const { port } = await startStub();
    const guard = guardFor(port, {
      url: new URL(`http://127.0.0.1:${port}/slow?token=fake-token`),
      timeoutMs: 50,
    });
    const error = await nodeSubscriptionTransport(guard.url.toString(), guard).catch(
      (failure: unknown) => failure as Error,
    );
    expect(error).toBeInstanceOf(SubscriptionFetchError);
    expect((error as Error).message).toBe('subscription fetch timed out');
    expect((error as Error).message).not.toContain('127.0.0.1');
  });

  it('reports a 3xx as redirectLocation and echoes no URL in the error', async () => {
    const { port } = await startStub();
    const guard = guardFor(port, {
      url: new URL(`http://127.0.0.1:${port}/redirect?token=fake-token`),
    });
    const result = await nodeSubscriptionTransport(guard.url.toString(), guard);
    expect(result.redirectLocation).toBe(
      'https://elsewhere.example.invalid/x?token=fake-token',
    );
    expect(result.body).toBe('');
    expect(result.bytes).toBe(0);

    // A redirect is never followed: the caller fails the sync with a paraphrased reason.
    const transport: SubscriptionTransport = async () =>
      nodeSubscriptionTransport(guard.url.toString(), guard);
    const error = await fetchSubscription(
      'https://sub.example.invalid/link?token=fake-token',
      transport,
    ).catch((failure: unknown) => failure as Error);
    expect((error as Error).message).toBe('subscription URL returned a redirect (not followed)');
    expect((error as Error).message).not.toContain('elsewhere');
    expect((error as Error).message).not.toContain('fake-token');
  });

  it('reads a normal body and answers a URL-free reason for a transport failure', async () => {
    const { port } = await startStub();
    const guard = guardFor(port);
    const result = await nodeSubscriptionTransport(guard.url.toString(), guard);
    expect(result.body).toContain('socks5://');
    expect(result.redirectLocation).toBeNull();

    // Nothing listens on port 1: the message must name a code, never the host or the token.
    const refusedGuard = guardFor(1, {
      url: new URL('http://127.0.0.1:1/sub?token=fake-token'),
      timeoutMs: 500,
    });
    const error = await nodeSubscriptionTransport(
      refusedGuard.url.toString(),
      refusedGuard,
    ).catch((failure: unknown) => failure as Error);
    expect((error as Error).message).toMatch(/subscription fetch failed|subscription fetch timed out/);
    expect((error as Error).message).not.toContain('127.0.0.1');
    expect((error as Error).message).not.toContain('fake-token');
  });

  it('never reports a non-2xx body as content', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not here');
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const guard = guardFor(address.port, {
      url: new URL(`http://127.0.0.1:${address.port}/missing`),
    });
    await expect(nodeSubscriptionTransport(guard.url.toString(), guard)).rejects.toThrow(
      'subscription returned HTTP 404',
    );
  });
});

describe('metadata and redaction helpers', () => {
  it('parses the subscription-userinfo header', () => {
    expect(parseSubscriptionUserInfo('upload=1; download=2; total=3; expire=1795405466')).toEqual({
      uploadBytes: 1,
      downloadBytes: 2,
      totalBytes: 3,
      expiresAt: 1_795_405_466_000,
    });
    expect(parseSubscriptionUserInfo(null)).toBeNull();
    expect(parseSubscriptionUserInfo('   ')).toBeNull();
    expect(parseSubscriptionUserInfo('expire=0')).toEqual({
      uploadBytes: null,
      downloadBytes: null,
      totalBytes: null,
      expiresAt: null,
    });
  });

  it('redacts the credential of a subscription URL', () => {
    // `URLSearchParams` re-encodes the marker, which is why the hint reads `%5Bredacted%5D`;
    // what matters is that the secret is gone and the rest of the URL survives.
    expect(redactSubscriptionUrl('https://sub.example.invalid/yuyunsvip?token=abcdef')).toBe(
      'https://sub.example.invalid/yuyunsvip?token=%5Bredacted%5D',
    );
    expect(redactSubscriptionUrl('https://h.example.invalid/x?sub=abc&page=2')).toBe(
      'https://h.example.invalid/x?sub=%5Bredacted%5D&page=2',
    );
    expect(redactSubscriptionUrl('https://h.example.invalid/no-query')).toBe(
      'https://h.example.invalid/no-query',
    );
    expect(redactSubscriptionUrl('[not a url]')).toBe('[redacted subscription url]');
    // Nothing of the credential survives in any spelling.
    expect(redactSubscriptionUrl('https://h.example.invalid/x?token=abcdef')).not.toContain('abcdef');
  });
});
