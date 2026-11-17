import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';

/**
 * A real, local egress path for the tests that must prove what happens on the wire: an HTTP
 * `CONNECT` proxy (the "node") in front of an HTTP server (the "upstream").
 *
 * Nothing in the code under test is replaced. The dialer opens a genuine tunnel through the
 * proxy, Node writes the request into it, and the proxy then behaves as the script says. That
 * is the only way to see whether the request had been written when a failure happened.
 * Not a test file itself, so vitest does not collect it.
 */

/** What a proxy does with one `CONNECT`. */
export type TunnelBehaviour =
  /** Answer 403: the tunnel never opens, so no byte of the request is ever written. */
  | 'refuse'
  /** Open the tunnel and pass everything through. */
  | 'tunnel'
  /** Open it and pass the request through, but drop the client once the upstream has all of it. */
  | 'cut-after-request';

export interface StubUpstream {
  port: number;
  /** Requests whose head and body the upstream has completely received. */
  requests: string[];
  close(): Promise<void>;
}

/**
 * What an upstream answers. `hang` reads the request and never replies; `cut` reads it and
 * drops the connection, which is a request that arrived and an answer that never will. A reply
 * with `stall` sends its head and body and then keeps the response open: an answer that is
 * still arriving when its caller gives up on it.
 */
export type UpstreamReply =
  | {
      status: number;
      body: string | Uint8Array;
      headers?: Record<string, string>;
      stall?: boolean;
    }
  | 'hang'
  | 'cut';

export interface StubProxy {
  port: number;
  /** `CONNECT`s received, refused ones included. */
  connects: number;
  close(): Promise<void>;
}

export interface StubEgress {
  /** The first upstream; most tests need only one. */
  upstream: StubUpstream;
  upstreams: StubUpstream[];
  proxies: StubProxy[];
  /** The behaviour each `CONNECT` got, in arrival order across all proxies. */
  dials: TunnelBehaviour[];
  close(): Promise<void>;
}

function portOf(server: Server | ReturnType<typeof createTcpServer>): number {
  return (server.address() as AddressInfo).port;
}

function listen<T extends Server | ReturnType<typeof createTcpServer>>(server: T): Promise<T> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function closeServer(server: Server | ReturnType<typeof createTcpServer>): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    if ('closeAllConnections' in server) server.closeAllConnections();
  });
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', () => resolve(''));
  });
}

/** An upstream that records every complete request and answers as `reply` says. */
export async function startStubUpstream(
  reply: (request: { method: string; path: string; body: string }) => UpstreamReply,
  onRequest: () => void = () => undefined,
): Promise<StubUpstream> {
  const requests: string[] = [];
  const sockets = new Set<Socket>();
  const server = createHttpServer(async (request, response) => {
    const body = await readBody(request);
    requests.push(`${request.method ?? 'GET'} ${request.url ?? ''}`);
    onRequest();
    const answer = reply({ method: request.method ?? 'GET', path: request.url ?? '', body });
    if (answer === 'hang') return;
    if (answer === 'cut') {
      request.socket.destroy();
      return;
    }
    response.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers });
    if (answer.stall) {
      response.write(answer.body);
      return;
    }
    response.end(answer.body);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await listen(server);
  return {
    port: portOf(server),
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

/** Read the `CONNECT` head, then run the behaviour the script picked for it. */
function serveConnect(
  client: Socket,
  hooks: {
    /** `targetPort` is the port of the `CONNECT`, which tells the upstreams apart. */
    behaviourFor: (targetPort: number) => TunnelBehaviour;
    onConnect: () => void;
    cuttable: Set<Socket>;
  },
): void {
  let head = '';
  const onData = (chunk: Buffer): void => {
    head += chunk.toString('latin1');
    if (!head.includes('\r\n\r\n')) return;
    client.off('data', onData);
    const target = /^CONNECT [^:\s]+:(\d+) /.exec(head);
    const upstreamPort = Number(target?.[1] ?? 0);
    hooks.onConnect();
    const behaviour = hooks.behaviourFor(upstreamPort);
    if (behaviour === 'refuse') {
      client.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n');
      return;
    }
    const upstream = connect(upstreamPort, '127.0.0.1');
    upstream.once('error', () => client.destroy());
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      client.pipe(upstream);
      if (behaviour === 'tunnel') {
        upstream.pipe(client);
        return;
      }
      // `cut-after-request`: the request reaches the upstream, the answer never comes back.
      // The upstream tells us when it has the whole request, and only then is the client cut.
      upstream.on('data', () => undefined);
      hooks.cuttable.add(client);
    });
    client.once('close', () => upstream.end());
    client.on('error', () => upstream.destroy());
  };
  client.on('data', onData);
  client.on('error', () => undefined);
}

/** One local `CONNECT` proxy; it tunnels to whatever local port the client asks for. */
export async function startStubProxy(
  behaviourFor: (targetPort: number) => TunnelBehaviour,
  cuttable: Set<Socket> = new Set(),
): Promise<StubProxy> {
  const state = { connects: 0 };
  const sockets = new Set<Socket>();
  const server = createTcpServer((client) => {
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    serveConnect(client, {
      behaviourFor,
      cuttable,
      onConnect: () => {
        state.connects += 1;
      },
    });
  });
  await listen(server);
  return {
    port: portOf(server),
    get connects() {
      return state.connects;
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

/**
 * `upstreamCount` upstreams and `proxyCount` proxies in front of all of them.
 *
 * `script(dial)` decides each `CONNECT` by its position in the global arrival order, so a
 * test says "the first dial is cut, the second works" without caring which node the plan
 * happened to try first.
 */
export async function startStubEgress(input: {
  reply: (request: { method: string; path: string; body: string }) => UpstreamReply;
  script: (dial: number) => TunnelBehaviour;
  proxyCount?: number;
  upstreamCount?: number;
}): Promise<StubEgress> {
  const cuttable = new Set<Socket>();
  const cutAll = (): void => {
    for (const client of cuttable) client.destroy();
    cuttable.clear();
  };
  const upstreams: StubUpstream[] = [];
  for (let index = 0; index < (input.upstreamCount ?? 1); index += 1) {
    upstreams.push(await startStubUpstream(input.reply, cutAll));
  }
  const dials: TunnelBehaviour[] = [];
  const behaviourFor = (): TunnelBehaviour => {
    const behaviour = input.script(dials.length);
    dials.push(behaviour);
    return behaviour;
  };
  const proxies: StubProxy[] = [];
  for (let index = 0; index < (input.proxyCount ?? 2); index += 1) {
    proxies.push(await startStubProxy(behaviourFor, cuttable));
  }
  return {
    upstream: upstreams[0] as StubUpstream,
    upstreams,
    proxies,
    dials,
    close: async () => {
      await Promise.all(proxies.map((proxy) => proxy.close()));
      await Promise.all(upstreams.map((upstream) => upstream.close()));
    },
  };
}

/** Wait until `condition` holds; the wire is asynchronous, a fixed sleep is not a proof. */
export async function waitUntil(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitUntil: the condition never held');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Let in-flight bytes land: used to show that something did *not* happen. */
export function settle(milliseconds = 150): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
