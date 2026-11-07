import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { createApiKey } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { queryAll, resetDbForTests } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress } from '@/lib/egress/binding';
import { createNode, updateNode } from '@/lib/egress/nodes/crud';
import { resetNodeAgents } from '@/lib/egress/dialer/agent';
import { createProvider } from '@/lib/providers';
import type { NodeStrategy } from '@/lib/egress/types';
import { prepareTestEnv } from '../unit/test-helpers';

/**
 * C-EGRESS acceptance, the missing half: the request really leaves through the node (AC-5),
 * the rotation really moves it (AC-6) and a dead node is replaced by the next one inside one
 * request (AC-17).
 *
 * Why the upstream host is a name that does not resolve: the whole point of the feature is
 * that the gateway does **not** dial the upstream itself. `egress-stub.invalid` has no DNS
 * record, so the direct path cannot succeed even by accident - a 200 here is proof that the
 * bytes travelled through the SOCKS5 tunnel, and `dns.lookup` on the same name is asserted to
 * fail so the test keeps that property if someone later "fixes" it by resolving locally.
 *
 * Everything runs over real loopback sockets: a real SOCKS5 server (RFC 1928), a real HTTP
 * upstream, and the real `POST /api/v1/messages` handler. Only the *name resolution* is faked,
 * which is exactly what a proxy does.
 *
 * This suite immediately earned its keep: it is the only place where a plain `http:` upstream
 * is dialed through a node, and that path was broken - `getNodeAgent()` handed node:http an
 * `https.Agent`, so every `http://` provider bound to an airport answered
 * `502 upstream request failed: Protocol "http:" not supported. Expected "https:"`.
 * `buildAgent()` now builds the agent that matches the request's protocol.
 */

const UPSTREAM_HOST = 'egress-stub.invalid';
const UPSTREAM_KEY = 'stub-upstream-credential';
const NOW = 1_700_000_000_000;

type ProxyMode = 'forward' | 'refuse';

interface SocksProxy {
  port: number;
  /** `host:port` of every CONNECT the proxy was asked for. */
  targets: string[];
  mode: ProxyMode;
  close: () => Promise<void>;
}

interface Upstream {
  port: number;
  requests: Array<{ path: string; stream: boolean; apiKey: string; body: string }>;
  close: () => Promise<void>;
}

const servers: Array<Server | HttpServer> = [];

function closeServer(server: Server | HttpServer): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

/** The upstream: one Anthropic-shaped answer, or a two-chunk SSE stream. */
async function startUpstream(): Promise<Upstream> {
  const requests: Upstream['requests'] = [];
  const server = createHttpServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      const stream = /"stream"\s*:\s*true/.test(body);
      requests.push({
        path: request.url ?? '',
        stream,
        apiKey: String(request.headers['x-api-key'] ?? ''),
        body,
      });
      if (stream) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write('event: message_start\ndata: {"type":"message_start"}\n\n');
        setTimeout(() => {
          response.write('event: content_block_delta\ndata: {"type":"content_block_delta"}\n\n');
          response.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
        }, 10);
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'msg_egress',
          type: 'message',
          role: 'assistant',
          model: 'stub-anthropic-model',
          content: [{ type: 'text', text: 'through the node' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no upstream port');
  return {
    port: address.port,
    requests,
    close: () => closeServer(server),
  };
}

/**
 * A SOCKS5 proxy that tunnels into the loopback upstream.
 *
 * It resolves the name itself (that is what makes `egress-stub.invalid` reachable at all) and
 * records every CONNECT, so the test can prove which node carried the request. In `refuse`
 * mode it answers REP 0x05, the failure a real node reports when the target is unreachable.
 */
async function startSocksProxy(forwardPort: number): Promise<SocksProxy> {
  const handle: Omit<SocksProxy, 'close'> = { port: 0, targets: [], mode: 'forward' };
  const server = createServer((socket: Socket) => {
    let buffer = Buffer.alloc(0);
    let stage: 'greeting' | 'request' | 'done' = 'greeting';
    socket.on('data', (chunk: Buffer) => {
      if (stage === 'done') return;
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 'greeting') {
        if (buffer.length < 2) return;
        const methodCount = buffer[1] as number;
        if (buffer.length < 2 + methodCount) return;
        buffer = buffer.subarray(2 + methodCount);
        socket.write(Buffer.from([0x05, 0x00])); // no authentication
        stage = 'request';
      }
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
        if (buffer.length < offset + 6) return;
        host = [...buffer.subarray(offset, offset + 4)].join('.');
        offset += 4;
      } else {
        socket.destroy();
        return;
      }
      handle.targets.push(`${host}:${buffer.readUInt16BE(offset)}`);
      const rest = buffer.subarray(offset + 2);
      stage = 'done';
      if (handle.mode === 'refuse') {
        socket.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        socket.end();
        return;
      }
      const upstream = connect(forwardPort, '127.0.0.1', () => {
        socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        if (rest.length > 0) upstream.write(rest);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on('error', () => socket.destroy());
    });
    socket.on('error', () => socket.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no proxy port');
  handle.port = address.port;
  return Object.assign(handle as SocksProxy, {
    close: () => closeServer(server),
  });
}

interface Harness {
  key: string;
  providerId: string;
  airportId: string;
  nodeA: string;
  nodeB: string;
  proxyA: SocksProxy;
  proxyB: SocksProxy;
  upstream: Upstream;
}

/** One airport with two socks5 nodes, a provider bound to it, and a client key. */
async function setup(strategy: NodeStrategy = 'failover'): Promise<Harness> {
  const upstream = await startUpstream();
  const proxyA = await startSocksProxy(upstream.port);
  const proxyB = await startSocksProxy(upstream.port);
  const provider = createProvider({
    name: 'egress-upstream',
    protocol: 'anthropic',
    baseUrl: `http://${UPSTREAM_HOST}:${upstream.port}`,
    apiKey: UPSTREAM_KEY,
  });
  const airport = createAirport({
    name: 'Alpha',
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  const nodeA = createNode({
    airportId: airport.id,
    raw: { name: 'NODE-A', protocol: 'socks5', server: '127.0.0.1', port: proxyA.port },
  }).id;
  const nodeB = createNode({
    airportId: airport.id,
    raw: { name: 'NODE-B', protocol: 'socks5', server: '127.0.0.1', port: proxyB.port },
  }).id;
  putProviderEgress(
    provider.id,
    { mode: 'airport', airportIds: [airport.id], strategy, allowDirectFallback: false },
    NOW,
  );
  const key = createApiKey('integration-client', newId(), NOW).key;
  return { key, providerId: provider.id, airportId: airport.id, nodeA, nodeB, proxyA, proxyB, upstream };
}

function sendChat(key: string, options: { stream?: boolean } = {}): Promise<Response> {
  return messagesRoute.POST(
    new Request('http://localhost/api/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({
        model: 'stub-anthropic-model',
        max_tokens: 16,
        stream: options.stream === true,
        messages: [{ role: 'user', content: 'egress ping' }],
      }),
    }),
  );
}

interface EgressLogRow {
  status: number;
  egress_airport_id: string | null;
  egress_node_id: string | null;
  egress_node_name: string | null;
  egress_attempts: number | null;
}

function lastLog(): EgressLogRow {
  const row = queryAll<EgressLogRow>(
    `SELECT status, egress_airport_id, egress_node_id, egress_node_name, egress_attempts
       FROM request_logs ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  )[0];
  if (!row) throw new Error('no request_logs row was written');
  return row;
}

describe('egress through a real SOCKS5 node (offline end-to-end)', () => {
  beforeEach(() => {
    prepareTestEnv();
    resetNodeAgents();
    delete process.env.AIRPORT_ALLOW_PRIVATE;
    delete process.env.AIRPORT_MAX_NODE_ATTEMPTS;
    delete process.env.AIRPORT_CORE;
  });

  afterEach(async () => {
    // Closing the sockets first keeps the next case from reusing a stale tunnel.
    resetNodeAgents();
  });

  afterAll(async () => {
    resetNodeAgents();
    for (const server of servers.splice(0)) await closeServer(server);
  });

  it('sends the request through the node: the upstream name has no other way out', async () => {
    const harness = await setup();
    try {
      // The direct path cannot reach the upstream: the published address is the tunnel's
      // name, and nothing answers there. That is what makes the 200 below evidence rather
      // than coincidence.
      const direct = await fetch(`http://${UPSTREAM_HOST}:${harness.upstream.port}/v1/messages`, {
        method: 'POST',
        signal: AbortSignal.timeout(3_000),
      }).then(
        (answer) => `answered ${answer.status}`,
        (error: unknown) => `failed: ${String(error)}`,
      );
      expect(direct).toMatch(/^failed:/);

      const response = await sendChat(harness.key);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { content: Array<{ text: string }> };
      expect(body.content[0]?.text).toBe('through the node');

      // The first node of the airport carried it, by name, and the upstream saw one call.
      expect(harness.proxyA.targets).toEqual([`${UPSTREAM_HOST}:${harness.upstream.port}`]);
      expect(harness.proxyB.targets).toEqual([]);
      expect(harness.upstream.requests).toHaveLength(1);
      expect(harness.upstream.requests[0]).toMatchObject({
        path: '/v1/messages',
        stream: false,
        apiKey: UPSTREAM_KEY,
      });

      // The four egress columns of the log row say where it left from.
      expect(lastLog()).toMatchObject({
        status: 200,
        egress_airport_id: harness.airportId,
        egress_node_id: harness.nodeA,
        egress_node_name: 'NODE-A',
        egress_attempts: 1,
      });

      // A node that carried a request is booked as healthy by the traffic path.
      const health = queryAll<{ id: string; health: string; last_probe_source: string }>(
        'SELECT id, health, last_probe_source FROM airport_nodes WHERE airport_id = ? ORDER BY position',
        [harness.airportId],
      );
      expect(health.map((row) => [row.id, row.health, row.last_probe_source])).toEqual([
        [harness.nodeA, 'ok', 'traffic'],
        [harness.nodeB, 'unknown', null],
      ]);
    } finally {
      await harness.proxyA.close();
      await harness.proxyB.close();
      await harness.upstream.close();
    }
  });

  it('streams the answer back chunk by chunk through the tunnel', async () => {
    const harness = await setup();
    try {
      const response = await sendChat(harness.key, { stream: true });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const text = await response.text();
      // Both SSE events survive the tunnel, in order, and the body was never re-framed.
      expect(text).toContain('event: message_start');
      expect(text).toContain('event: message_stop');
      expect(text.indexOf('message_start')).toBeLessThan(text.indexOf('message_stop'));
      expect(harness.upstream.requests[0]?.stream).toBe(true);
    } finally {
      await harness.proxyA.close();
      await harness.proxyB.close();
      await harness.upstream.close();
    }
  });

  it('replaces a node that cannot be dialled inside the same request', async () => {
    const harness = await setup();
    try {
      harness.proxyA.mode = 'refuse';

      const response = await sendChat(harness.key);
      expect(response.status).toBe(200);
      await response.text();

      // Two attempts, and the second node is the one that served.
      expect(lastLog()).toMatchObject({
        status: 200,
        egress_node_name: 'NODE-B',
        egress_attempts: 2,
      });
      expect(harness.proxyA.targets).toEqual([`${UPSTREAM_HOST}:${harness.upstream.port}`]);
      expect(harness.proxyB.targets).toEqual([`${UPSTREAM_HOST}:${harness.upstream.port}`]);
      // The failure is booked against the node, never against the key.
      const nodes = queryAll<{ id: string; health: string; consecutive_failures: number }>(
        'SELECT id, health, consecutive_failures FROM airport_nodes WHERE airport_id = ? ORDER BY position',
        [harness.airportId],
      );
      expect(nodes.map((row) => [row.id, row.health, row.consecutive_failures])).toEqual([
        [harness.nodeA, 'failing', 1],
        [harness.nodeB, 'ok', 0],
      ]);
    } finally {
      await harness.proxyA.close();
      await harness.proxyB.close();
      await harness.upstream.close();
    }
  });

  it('rotates two requests onto different nodes (round-robin)', async () => {
    const harness = await setup('round-robin');
    try {
      await (await sendChat(harness.key)).text();
      const first = lastLog();
      await (await sendChat(harness.key)).text();
      const second = lastLog();

      expect([first.egress_node_name, second.egress_node_name]).toEqual(['NODE-A', 'NODE-B']);
      expect(harness.proxyA.targets).toHaveLength(1);
      expect(harness.proxyB.targets).toHaveLength(1);
    } finally {
      await harness.proxyA.close();
      await harness.proxyB.close();
      await harness.upstream.close();
    }
  });

  it('refuses instead of dialling from the server IP when the pool is empty', async () => {
    const harness = await setup();
    try {
      updateNode(harness.nodeA, { enabled: false });
      updateNode(harness.nodeB, { enabled: false });

      const response = await sendChat(harness.key);
      expect(response.status).toBe(503);
      const body = (await response.text()).toLowerCase();
      expect(body).toContain('no usable node');

      // The decisive part: no socket was opened anywhere, so the request did not fall back to
      // the gateway's own address - it simply failed, which is the configured behaviour.
      expect(harness.proxyA.targets).toEqual([]);
      expect(harness.proxyB.targets).toEqual([]);
      expect(harness.upstream.requests).toEqual([]);
      expect(lastLog()).toMatchObject({ status: 503, egress_node_name: null, egress_attempts: null });
    } finally {
      await harness.proxyA.close();
      await harness.proxyB.close();
      await harness.upstream.close();
    }
  });
});
