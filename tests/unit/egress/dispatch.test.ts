import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAirport } from '@/lib/egress/airports/crud';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { createNode } from '@/lib/egress/nodes/crud';
import { resetNodeAgents } from '@/lib/egress/dialer/agent';
import { EgressError, type EgressNode } from '@/lib/egress/types';
import { execute } from '@/lib/db';
import { prepareTestEnv } from '../test-helpers';

/**
 * The single egress entry point of the relay.
 *
 * `{kind:'direct'}` must stay byte-for-byte the global `fetch` call this gateway made
 * before the feature existed; `{kind:'node'}` must never reach `fetchImpl` at all. The
 * error split is the other contract: only an `EgressError` means "blame the node".
 */

function directNode(overrides: Partial<EgressNode> = {}): EgressNode {
  return {
    id: 'node-1',
    airportId: 'airport-1',
    airportName: 'Alpha',
    name: 'HK-1',
    protocol: 'socks5',
    server: 'hk1.example.invalid',
    port: 1080,
    transport: null,
    security: null,
    sni: null,
    coreName: null,
    engine: 'builtin',
    enabled: true,
    position: 0,
    health: 'ok',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastLatencyMs: null,
    ...overrides,
  };
}

describe('upstreamFetch egress=direct', () => {
  it('calls fetchImpl with the init it was given, unchanged but for the signal', async () => {
    const response = new Response('hello', { status: 200 });
    const fetchImpl = vi.fn(async () => response);
    const controller = new AbortController();
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      signal: controller.signal,
    };

    const result = await upstreamFetch('https://upstream.example.invalid/v1/messages', init, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toBe(response);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, passed] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://upstream.example.invalid/v1/messages');
    expect(passed).toEqual({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      signal: controller.signal,
    });
  });

  it('is the default: no plan means a direct call', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await upstreamFetch('https://upstream.example.invalid/x', {}, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reads the signal from init.signal when options.signal is absent', async () => {
    const initController = new AbortController();
    const optionController = new AbortController();
    const fetchImpl = vi.fn(async () => new Response('ok'));

    await upstreamFetch('https://upstream.example.invalid/x', { signal: initController.signal }, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBe(
      initController.signal,
    );

    // An explicit option wins over the init one (the relay merges its own timeout first).
    await upstreamFetch('https://upstream.example.invalid/x', { signal: initController.signal }, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      signal: optionController.signal,
    });
    expect((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].signal).toBe(
      optionController.signal,
    );
  });

  it('keeps an EgressError and a plain error distinct', async () => {
    const egress = new EgressError('the tunnel refused the connection');
    const fetchImpl = vi.fn(async () => {
      throw egress;
    });
    await expect(
      upstreamFetch('https://upstream.example.invalid/x', {}, {
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toBe(egress);

    const plain = new TypeError('fetch failed');
    await expect(
      upstreamFetch('https://upstream.example.invalid/x', {}, {
        fetchImpl: (async () => {
          throw plain;
        }) as unknown as typeof fetch,
      }),
    ).rejects.toBe(plain);
  });
});

describe('upstreamFetch egress=node', () => {
  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
    resetNodeAgents();
  });

  it('never calls fetchImpl: the node path dials its own connection', async () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    // A node whose proxy port is closed: the dial fails, which is exactly the proof that
    // the request went to the dialer instead of the injected `fetch`.
    const created = createNode({
      airportId: airport.id,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: '127.0.0.1',
        port: 1,
        credential: 'user:pass',
      },
    });
    const fetchImpl = vi.fn(async () => new Response('should never be used'));

    const failure = await upstreamFetch(
      'https://upstream.example.invalid/v1/messages',
      { method: 'GET' },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        egress: { kind: 'node', node: directNode({ id: created.id }), engine: 'builtin' },
        timeoutMs: 1_000,
      },
    ).catch((error: unknown) => error);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toMatch(/ECONNREFUSED|egress handshake timed out|proxy closed/);
  });

  it('fails with an EgressError when the core engine is not enabled', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope'));
    const failure = await upstreamFetch('https://upstream.example.invalid/x', {}, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      egress: { kind: 'node', node: directNode({ engine: 'core', coreName: 'ar-x' }), engine: 'core' },
    }).catch((error: unknown) => error);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toBe(
      'the egress core is not enabled, so core nodes cannot be dialed',
    );
  });

  it('blames the node, not the client, when its credential cannot be decrypted', async () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    const created = createNode({
      airportId: airport.id,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: '127.0.0.1',
        port: 1,
        credential: 'user:pass',
      },
    });
    // A rotated ENCRYPTION_KEY is the realistic cause; the ciphertext is simply unreadable.
    execute('UPDATE airport_nodes SET credential_enc = ? WHERE id = ?', [
      'v1.bm90LWEtcmVhbC1jaXBoZXJ0ZXh0',
      created.id,
    ]);

    const failure = await upstreamFetch('https://upstream.example.invalid/x', {}, {
      egress: { kind: 'node', node: directNode({ id: created.id }), engine: 'builtin' },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toBe('the stored credential of this node cannot be decrypted');
  });

  it('rejects a non-http(s) target without dialing anything', async () => {
    const failure = await upstreamFetch('ftp://upstream.example.invalid/x', {}, {
      egress: { kind: 'node', node: directNode(), engine: 'builtin' },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toMatch(/egress target must be http\(s\)/);
  });
});
