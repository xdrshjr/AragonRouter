import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SOCKS5_REPLY_MESSAGES, openSocks5Tunnel } from '@/lib/egress/dialer/socks5';
import { EgressError } from '@/lib/egress/types';

/**
 * The SOCKS5 handshake against a local fake proxy (`net.createServer`), so the wire format
 * is asserted byte by byte without a real node: which methods are offered, whether a
 * hostname is sent as ATYP=3 (remote DNS is the point of the feature), and how every reply
 * code maps onto the message an operator reads in the console.
 */

interface Recorder {
  offered: number[];
  auth: { version: number; user: string; password: string } | null;
  request: number[];
  target: { host: string; port: number } | null;
}

interface ProxyOptions {
  /** Method the server picks in the greeting reply. */
  method?: number;
  /** `false` answers 0x01 to the username/password sub-negotiation. */
  authOk?: boolean;
  /** SOCKS5 reply code of the CONNECT answer. */
  rep?: number;
  /** Write every server-side message one byte at a time, with a pause in between. */
  split?: boolean;
  /** Stop talking at this point of the handshake. */
  hang?: 'greeting' | 'connect';
  /** Echo everything after a successful CONNECT, which proves the tunnel is usable. */
  echo?: boolean;
}

/** A byte queue over a socket: `read(n)` waits for exactly n bytes, like `SocketChannel`. */
class ByteQueue {
  private chunks: Buffer[] = [];
  private waiters: Array<() => void> = [];
  private closed = false;

  constructor(socket: Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.chunks.push(chunk);
      this.wakeAll();
    });
    socket.on('close', () => {
      this.closed = true;
      this.wakeAll();
    });
    socket.on('error', () => {
      this.closed = true;
      this.wakeAll();
    });
  }

  private wakeAll(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter();
  }

  private buffered(): Buffer {
    return this.chunks.length === 1 ? (this.chunks[0] as Buffer) : Buffer.concat(this.chunks);
  }

  async read(count: number): Promise<Buffer> {
    while (this.buffered().length < count) {
      if (this.closed) throw new Error('proxy connection closed');
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    const all = this.buffered();
    const head = Buffer.from(all.subarray(0, count));
    const rest = all.subarray(count);
    this.chunks = rest.length > 0 ? [rest] : [];
    return head;
  }
}

async function write(socket: Socket, data: Buffer, split = false): Promise<void> {
  if (!split) {
    socket.write(data);
    return;
  }
  for (const byte of data) {
    socket.write(Buffer.from([byte]));
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const servers: Server[] = [];

async function startProxy(options: ProxyOptions = {}): Promise<{ port: number; recorder: Recorder }> {
  const recorder: Recorder = { offered: [], auth: null, request: [], target: null };
  const server = createServer((socket) => {
    void serve(socket, options, recorder).catch(() => socket.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { port: address.port, recorder };
}

async function serve(socket: Socket, options: ProxyOptions, recorder: Recorder): Promise<void> {
  const queue = new ByteQueue(socket);
  const greeting = await queue.read(2);
  expect(greeting[0]).toBe(0x05);
  const methods = await queue.read(greeting[1] as number);
  recorder.offered = [...methods];

  if (options.hang === 'greeting') return;
  const chosen = options.method ?? 0x00;
  await write(socket, Buffer.from([0x05, chosen]), options.split);
  if (chosen === 0xff) {
    socket.end();
    return;
  }

  if (chosen === 0x02) {
    const [version, userLength] = await queue.read(2);
    const user = await queue.read(userLength as number);
    const [passwordLength] = await queue.read(1);
    const password = await queue.read(passwordLength as number);
    recorder.auth = {
      version: version as number,
      user: user.toString('utf8'),
      password: password.toString('utf8'),
    };
    const status = options.authOk === false ? 0x01 : 0x00;
    await write(socket, Buffer.from([0x01, status]), options.split);
    if (status !== 0x00) {
      socket.end();
      return;
    }
  }

  if (options.hang === 'connect') return;
  const head = await queue.read(4);
  recorder.request = [...head];
  let host: string;
  if (head[3] === 0x01) {
    host = [...(await queue.read(4))].join('.');
  } else if (head[3] === 0x03) {
    const length = (await queue.read(1))[0] as number;
    host = (await queue.read(length)).toString('utf8');
  } else {
    host = (await queue.read(16)).toString('hex');
  }
  const port = (await queue.read(2)).readUInt16BE(0);
  recorder.target = { host, port };

  const rep = options.rep ?? 0x00;
  await write(socket, Buffer.from([0x05, rep, 0x00, 0x01, 0, 0, 0, 0, 0, 0]), options.split);
  if (rep !== 0x00) {
    socket.end();
    return;
  }
  if (options.echo) socket.on('data', (chunk) => socket.write(chunk));
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

const DOMAIN = 'upstream.example.invalid';

describe('openSocks5Tunnel handshake', () => {
  it('negotiates no-auth and sends the hostname as ATYP=3', async () => {
    const { port, recorder } = await startProxy({ echo: true });
    const socket = await openSocks5Tunnel({
      proxy: { host: '127.0.0.1', port },
      target: { host: DOMAIN, port: 443 },
      timeoutMs: 2_000,
    });
    try {
      expect(recorder.offered).toEqual([0x00]);
      expect(recorder.request).toEqual([0x05, 0x01, 0x00, 0x03]);
      expect(recorder.target).toEqual({ host: DOMAIN, port: 443 });
      expect(recorder.auth).toBeNull();

      // The tunnel carries bytes once the handshake is done.
      const received = new Promise<string>((resolve) => {
        socket.once('data', (chunk: Buffer) => resolve(chunk.toString('utf8')));
      });
      socket.write('ping');
      await expect(received).resolves.toBe('ping');
    } finally {
      socket.destroy();
    }
  });

  it('sends an IPv4 literal as ATYP=1', async () => {
    const { port, recorder } = await startProxy();
    const socket = await openSocks5Tunnel({
      proxy: { host: '127.0.0.1', port },
      target: { host: '93.184.216.34', port: 80 },
      timeoutMs: 2_000,
    });
    socket.destroy();
    expect(recorder.request[3]).toBe(0x01);
    expect(recorder.target).toEqual({ host: '93.184.216.34', port: 80 });
  });

  it('negotiates the username/password method when a credential is given', async () => {
    const { port, recorder } = await startProxy({ method: 0x02 });
    const socket = await openSocks5Tunnel({
      proxy: { host: '127.0.0.1', port },
      target: { host: DOMAIN, port: 443 },
      credentials: { username: 'hk-user', password: 'hk-pass' },
      timeoutMs: 2_000,
    });
    socket.destroy();
    expect(recorder.offered).toEqual([0x00, 0x02]);
    expect(recorder.auth).toEqual({ version: 0x01, user: 'hk-user', password: 'hk-pass' });
    expect(recorder.target).toEqual({ host: DOMAIN, port: 443 });
  });

  it('fails when the proxy rejects the credential', async () => {
    const { port } = await startProxy({ method: 0x02, authOk: false });
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        credentials: { username: 'u', password: 'p' },
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow('socks5 authentication rejected');
  });

  it('fails when the proxy accepts none of our methods', async () => {
    const { port } = await startProxy({ method: 0xff });
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow('socks5 proxy rejected our methods');
  });

  it('survives a proxy that writes its answers one byte at a time', async () => {
    const { port, recorder } = await startProxy({ split: true });
    const socket = await openSocks5Tunnel({
      proxy: { host: '127.0.0.1', port },
      target: { host: DOMAIN, port: 8443 },
      timeoutMs: 5_000,
    });
    // The handshake completed even though every server byte arrived in its own segment:
    // a bare `socket.once('data')` would have failed here on a split packet.
    expect(recorder.offered).toEqual([0x00]);
    expect(recorder.request).toEqual([0x05, 0x01, 0x00, 0x03]);
    expect(recorder.target).toEqual({ host: DOMAIN, port: 8443 });
    socket.destroy();
  });
});

describe('openSocks5Tunnel reply codes', () => {
  it('maps all eight RFC 1928 reply codes onto their message', async () => {
    expect(Object.keys(SOCKS5_REPLY_MESSAGES)).toHaveLength(8);
    for (const code of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { port } = await startProxy({ rep: code });
      const failure = await openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        timeoutMs: 2_000,
      }).catch((error: unknown) => error);
      expect(failure, `REP ${code}`).toBeInstanceOf(EgressError);
      expect((failure as Error).message).toBe(SOCKS5_REPLY_MESSAGES[code]);
    }
    expect(SOCKS5_REPLY_MESSAGES[0x05]).toBe('connection refused by target');
  });
});

describe('openSocks5Tunnel deadlines', () => {
  it('times out when the proxy never answers the greeting', async () => {
    const { port } = await startProxy({ hang: 'greeting' });
    const failure = await openSocks5Tunnel({
      proxy: { host: '127.0.0.1', port },
      target: { host: DOMAIN, port: 443 },
      timeoutMs: 60,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toBe('egress handshake timed out');
  });

  it('times out when the proxy accepts the greeting and then says nothing', async () => {
    const { port } = await startProxy({ hang: 'connect' });
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        timeoutMs: 60,
      }),
    ).rejects.toThrow('egress handshake timed out');
  });

  it('stops the handshake when the caller aborts', async () => {
    const { port } = await startProxy({ hang: 'greeting' });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        signal: controller.signal,
        timeoutMs: 5_000,
      }),
    ).rejects.toThrow('egress dial aborted');
  });

  it('fails fast when nothing listens on the proxy port', async () => {
    const { port } = await startProxy();
    const servers2 = servers.splice(0);
    await Promise.all(
      servers2.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: DOMAIN, port: 443 },
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow(/ECONNREFUSED|egress handshake timed out|proxy closed the connection/);
  });

  it('refuses a target name that cannot fit the one-byte length field', async () => {
    const { port } = await startProxy();
    await expect(
      openSocks5Tunnel({
        proxy: { host: '127.0.0.1', port },
        target: { host: `${'a'.repeat(256)}.invalid`, port: 443 },
        timeoutMs: 2_000,
      }),
    ).rejects.toThrow('socks5 target name must be 1-255 bytes');
  });
});
