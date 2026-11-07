import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import { probeNode, probeEndpoint, testNode } from '@/lib/egress/nodes/probe';
import { readCoreStatus } from '@/lib/egress/core/process';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * The node probe: the thing behind "look at the health" and "test automatically".
 *
 * A local fake SOCKS5 proxy answers the handshake, and the mode of the fake decides the four
 * outcomes an operator has to be able to tell apart: a live tunnel that carries an HTTP
 * answer, a refusal from the proxy, a tunnel that swallows the request, and a protocol the
 * configured engine cannot dial at all (which is *not* a node fault).
 *
 * The probe measures to the first response byte on purpose, so "the handshake worked but
 * nothing comes back" must end in `failing` with an explanation, not in `ok`.
 */

const PROBE_HOST = 'probe.example.invalid';

interface FakeProxy {
  port: number;
  /** Remote names the proxy was asked to reach; proves the name is resolved on its side. */
  targets: Array<{ host: string; port: number }>;
  close: () => Promise<void>;
}

type ProxyMode = 'answer' | 'refuse' | 'silent' | 'slow';

const servers: Server[] = [];

/**
 * A SOCKS5 server that never dials anything.
 *
 * It records the CONNECT target and then, depending on `mode`, answers with a canned HTTP
 * response (204), refuses the CONNECT (REP 0x05), or accepts and stays silent.
 */
async function startFakeProxy(mode: ProxyMode): Promise<FakeProxy> {
  const targets: Array<{ host: string; port: number }> = [];
  const server = createServer((socket: Socket) => {
    let buffer = Buffer.alloc(0);
    let state: 'greeting' | 'request' | 'done' = 'greeting';
    socket.on('data', (chunk: Buffer) => {
      if (state === 'done') return;
      buffer = Buffer.concat([buffer, chunk]);
      if (state === 'greeting') {
        // ver, nmethods, methods...
        if (buffer.length < 2) return;
        if (buffer[0] !== 0x05) {
          socket.destroy();
          return;
        }
        const methodCount = buffer[1] as number;
        if (buffer.length < 2 + methodCount) return;
        buffer = buffer.subarray(2 + methodCount);
        // No authentication: these nodes carry no credential.
        socket.write(Buffer.from([0x05, 0x00]));
        state = 'request';
      }
      // request: ver, cmd, rsv, atyp, addr, port
      if (buffer.length < 4) return;
      const atyp = buffer[3] as number;
      let offset = 4;
      let host = '';
      if (atyp === 0x03) {
        if (buffer.length < offset + 1) return;
        const length = buffer[offset] as number;
        if (buffer.length < offset + 1 + length + 2) return;
        host = buffer.subarray(offset + 1, offset + 1 + length).toString('utf8');
        offset += 1 + length;
      } else if (atyp === 0x01) {
        if (buffer.length < offset + 4 + 2) return;
        host = [...buffer.subarray(offset, offset + 4)].join('.');
        offset += 4;
      } else {
        socket.destroy();
        return;
      }
      targets.push({ host, port: buffer.readUInt16BE(offset) });
      state = 'done';
      if (mode === 'refuse') {
        socket.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        socket.end();
        return;
      }
      socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
      if (mode === 'silent') return;
      const reply = 'HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n';
      if (mode === 'slow') setTimeout(() => socket.write(reply), 200);
      else socket.write(reply);
    });
    socket.on('error', () => socket.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no proxy port');
  return {
    port: address.port,
    targets,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe('probeNode', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
    delete process.env.AIRPORT_SLOW_MS;
    delete process.env.AIRPORT_PROBE_TIMEOUT_MS;
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    delete process.env.AIRPORT_SLOW_MS;
  });

  function addNode(raw: Record<string, unknown>): string {
    return createNode({ airportId: airport.id, raw }).id;
  }

  const probeUrlFor = (port: number): string => `http://${PROBE_HOST}:${port}/generate_204`;

  it('reports a protocol the running engine cannot dial as unmeasurable, not as a fault', async () => {
    const nodeId = addNode({
      name: 'VL-1',
      protocol: 'vless',
      server: 'vless.example.invalid',
      port: 443,
      credential: 'uuid',
    });

    const result = await probeNode(nodeId, { probeUrl: 'http://probe.example.invalid/' });

    // health:null is the contract for "this says nothing about the node".
    expect(result).toMatchObject({ ok: false, health: null });
    expect(result.message).toContain('needs the egress core');
  });

  it('measures a live tunnel to the first response byte and books it as ok', async () => {
    const proxy = await startFakeProxy('answer');
    const nodeId = addNode({
      name: 'HK-1',
      protocol: 'socks5',
      server: '127.0.0.1',
      port: proxy.port,
    });

    const result = await testNode(nodeId, {
      timeoutMs: 2_000,
      probeUrl: probeUrlFor(7_777),
    });

    expect(result).toMatchObject({ ok: true, health: 'ok', message: 'ok', source: 'builtin' });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    // The name went to the proxy (ATYP=domain), not through a local lookup.
    expect(proxy.targets).toEqual([{ host: PROBE_HOST, port: 7_777 }]);
    const row = queryOne<{ health: string; last_probe_source: string; success_count: number }>(
      'SELECT health, last_probe_source, success_count FROM airport_nodes WHERE id = ?',
      [nodeId],
    );
    expect(row).toMatchObject({ health: 'ok', last_probe_source: 'manual', success_count: 1 });
  });

  it('turns a proxy refusal into a readable failure', async () => {
    const proxy = await startFakeProxy('refuse');
    const nodeId = addNode({
      name: 'HK-2',
      protocol: 'socks5',
      server: '127.0.0.1',
      port: proxy.port,
    });

    const result = await probeNode(nodeId, {
      timeoutMs: 2_000,
      probeUrl: probeUrlFor(7_777),
    });

    expect(result).toMatchObject({ ok: false, health: 'failing' });
    expect(result.message).toBe('connection refused by target');
  });

  it('fails a tunnel that accepts the request and then says nothing', async () => {
    const proxy = await startFakeProxy('silent');
    const nodeId = addNode({
      name: 'HK-3',
      protocol: 'socks5',
      server: '127.0.0.1',
      port: proxy.port,
    });

    const result = await probeNode(nodeId, {
      timeoutMs: 150,
      probeUrl: probeUrlFor(7_777),
    });

    // The handshake succeeded, so this is the case a bare "is the port open" check misses.
    expect(result).toMatchObject({ ok: false, health: 'failing' });
    expect(result.message).toBe('probe timed out');
  });

  it('calls a slow node degraded instead of healthy', async () => {
    process.env.AIRPORT_SLOW_MS = '100';
    const proxy = await startFakeProxy('slow');
    const nodeId = addNode({
      name: 'HK-4',
      protocol: 'socks5',
      server: '127.0.0.1',
      port: proxy.port,
    });

    const result = await probeNode(nodeId, {
      timeoutMs: 2_000,
      probeUrl: probeUrlFor(7_777),
    });

    expect(result.ok).toBe(true);
    expect(result.health).toBe('degraded');
    expect(result.latencyMs).toBeGreaterThanOrEqual(100);
  });

  it('says the core is not running instead of blaming the node', async () => {
    process.env.AIRPORT_CORE = 'mihomo';
    const nodeId = addNode({
      name: 'VL-2',
      protocol: 'vless',
      server: 'vless.example.invalid',
      port: 443,
      credential: 'uuid',
    });

    const result = await probeNode(nodeId, { probeUrl: probeUrlFor(7_777) });

    expect(result).toMatchObject({ ok: false, health: null, source: 'core' });
    expect(result.message).toBe('the egress core is not running');
    expect(readCoreStatus().running).toBe(false);
    delete process.env.AIRPORT_CORE;
    // Nothing was booked: a stopped core is an engine fact, not a node failure.
    const row = queryOne<{ health: string; consecutive_failures: number }>(
      'SELECT health, consecutive_failures FROM airport_nodes WHERE id = ?',
      [nodeId],
    );
    expect(row).toMatchObject({ health: 'unknown', consecutive_failures: 0 });
  });

  /**
   * `testNode()` takes a `probeUrl` so an airport-wide test resolves the URL once, but the
   * callers only pass a `timeoutMs` - so the option had no user and a bad
   * `AIRPORT_PROBE_URL` would be re-parsed per node. This pins that the option really wins
   * over the environment, which is what makes the shared URL a fix rather than dead weight.
   */
  it('uses the injected probe URL instead of re-reading the environment', async () => {
    const proxy = await startFakeProxy('answer');
    const nodeId = addNode({
      name: 'HK-5',
      protocol: 'socks5',
      server: '127.0.0.1',
      port: proxy.port,
    });
    // An invalid value would throw out of `getAirportProbeUrl()` if anyone re-read it.
    process.env.AIRPORT_PROBE_URL = 'not a url';
    try {
      const result = await testNode(nodeId, { timeoutMs: 2_000, probeUrl: probeUrlFor(9_999) });

      expect(result).toMatchObject({ ok: true, health: 'ok' });
      expect(proxy.targets).toEqual([{ host: PROBE_HOST, port: 9_999 }]);
    } finally {
      delete process.env.AIRPORT_PROBE_URL;
    }
  });

  it('splits the configured probe URL into the pieces a raw request needs', () => {

    expect(probeEndpoint('https://example.invalid:8443/generate_204?x=1')).toEqual({
      host: 'example.invalid',
      port: 8443,
      path: '/generate_204?x=1',
      secure: true,
    });
    expect(probeEndpoint('http://example.invalid/')).toMatchObject({ port: 80, secure: false });
    expect(probeEndpoint('https://example.invalid/')).toMatchObject({ port: 443, secure: true });
  });
});
