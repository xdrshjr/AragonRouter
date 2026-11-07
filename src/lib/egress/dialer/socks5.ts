import type * as Net from 'node:net';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { EgressError } from '@/lib/egress/types';

/**
 * SOCKS5 tunnel dialing (RFC 1928), zero dependencies.
 *
 * Two rules make this code correct rather than merely working:
 *
 *  1. **Domain addresses (ATYP=0x03) are sent for hostnames.** Letting the proxy resolve
 *     the name is the whole point of the feature: a local lookup would leak the target to
 *     the host's DNS *and* make a poisoned name unreachable even though the node works.
 *  2. **Every read goes through {@link SocketChannel}**, which buffers until the requested
 *     number of bytes arrived. A bare `socket.once('data')` returns whatever the kernel
 *     had ready, so a split packet makes the handshake fail at random.
 */

/** RFC 1928 reply codes -> the text that lands in `airport_nodes.last_error`. */
export const SOCKS5_REPLY_MESSAGES: Readonly<Record<number, string>> = {
  0x01: 'general SOCKS server failure',
  0x02: 'connection not allowed by ruleset',
  0x03: 'network unreachable',
  0x04: 'host unreachable',
  0x05: 'connection refused by target',
  0x06: 'TTL expired',
  0x07: 'command not supported',
  0x08: 'address type not supported',
};

const SOCKS_VERSION = 0x05;
const METHOD_NO_AUTH = 0x00;
const METHOD_USERNAME_PASSWORD = 0x02;
const METHOD_UNACCEPTABLE = 0xff;
const AUTH_VERSION = 0x01;
const COMMAND_CONNECT = 0x01;
const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;
/** Longest hostname header we accept; a longer name is a bug, not a slow network. */
const DOMAIN_MAX_BYTES = 255;

export interface Socks5Credentials {
  username?: string;
  password?: string;
}

export interface Socks5TunnelInput {
  proxy: { host: string; port: number };
  target: { host: string; port: number };
  credentials?: Socks5Credentials;
  signal?: AbortSignal;
  timeoutMs: number;
}

/**
 * A byte-oriented view of a live socket with one absolute deadline.
 *
 * The socket's own `timeout` event is not enough: it fires on inactivity, while a handshake
 * needs "the remaining wall clock", and it says nothing about an abort. Both are folded
 * into {@link SocketChannel.read}.
 */
export class SocketChannel {
  private pending: Buffer = Buffer.alloc(0);
  private failure: Error | null = null;
  private closed = false;
  private readonly deadline: number;

  constructor(
    private readonly socket: Net.Socket,
    timeoutMs: number,
    private readonly signal?: AbortSignal,
  ) {
    this.deadline = Date.now() + Math.max(1, timeoutMs);
    socket.on('error', (error: Error) => {
      this.failure = error;
    });
    socket.on('close', () => {
      this.closed = true;
    });
    if (signal) {
      const abort = (): void => {
        this.failure = new EgressError('egress dial aborted');
        socket.destroy();
      };
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }
  }

  /** The raw socket, for the connect/close race only. Does not hand over buffered bytes. */
  get raw(): Net.Socket {
    return this.socket;
  }

  /**
   * Hand the socket back with any over-read bytes pushed back into it.
   *
   * The handshake may have read past the last reply byte (a proxy is free to send the
   * reply and anything else in one segment); dropping those bytes would corrupt the TLS
   * handshake that starts on this socket next.
   */
  detach(): Net.Socket {
    if (this.pending.length > 0) this.socket.unshift(this.pending);
    this.pending = Buffer.alloc(0);
    return this.socket;
  }

  destroy(): void {
    this.socket.destroy();
  }

  /** Buffer exactly `count` bytes or fail; the deadline and the abort both end the wait. */
  async read(count: number): Promise<Buffer> {
    while (this.pending.length < count) {
      const chunk = await this.nextChunk();
      this.pending = Buffer.concat([this.pending, chunk]);
    }
    const head = this.pending.subarray(0, count);
    this.pending = this.pending.subarray(count);
    return head;
  }

  /** Write and wait for the bytes to be handed to the kernel. */
  async write(data: Buffer): Promise<void> {
    if (this.failure) throw new EgressError(describe(this.failure, 'write failed'));
    await new Promise<void>((resolve, reject) => {
      this.socket.write(data, (error) => {
        if (error) reject(new EgressError(describe(error, 'write failed')));
        else resolve();
      });
    });
  }

  private nextChunk(): Promise<Buffer> {
    if (this.failure) return Promise.reject(new EgressError(describe(this.failure, 'dial failed')));
    if (this.closed) return Promise.reject(new EgressError('proxy closed the connection'));
    const remaining = this.deadline - Date.now();
    if (remaining <= 0) return Promise.reject(new EgressError('egress handshake timed out'));
    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new EgressError('egress handshake timed out'));
      }, remaining);
      const onReadable = (): void => {
        const chunk = this.socket.read() as Buffer | null;
        if (chunk === null || chunk.length === 0) return;
        cleanup();
        resolve(chunk);
      };
      const onClose = (): void => {
        cleanup();
        reject(new EgressError(describe(this.failure, 'proxy closed the connection')));
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        this.socket.off('readable', onReadable);
        this.socket.off('close', onClose);
      };
      this.socket.on('readable', onReadable);
      this.socket.once('close', onClose);
    });
  }
}

function describe(error: Error | null, fallback: string): string {
  if (!error) return fallback;
  const code = (error as NodeJS.ErrnoException).code;
  return code ? `${code}: ${error.message}` : error.message;
}

/** Open a raw TCP connection to `target` with the same deadline/abort discipline. */
export async function connectSocket(
  target: { host: string; port: number },
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Net.Socket> {
  const net = nodeBuiltin<typeof Net>('node:net');
  const socket = net.connect({ host: target.host, port: target.port });
  socket.setNoDelay(true);
  const channel = new SocketChannel(socket, timeoutMs, signal);
  try {
    await waitForConnect(channel);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error instanceof EgressError ? error : new EgressError(describeError(error));
  }
}

/**
 * Wait for the connection to come up.
 *
 * `net.connect` reports success with `connect` and failure with `error`; both close the
 * channel, so racing the two listeners covers a refused connection as well as a timeout.
 */
function waitForConnect(channel: SocketChannel): Promise<void> {
  const socket = channel.raw;
  return new Promise<void>((resolve, reject) => {
    const onConnect = (): void => {
      cleanup();
      resolve();
    };
    const onClose = (): void => {
      cleanup();
      reject(new EgressError('proxy closed the connection during connect'));
    };
    const cleanup = (): void => {
      socket.off('connect', onConnect);
      socket.off('close', onClose);
    };
    socket.once('connect', onConnect);
    socket.once('close', onClose);
    if (!socket.connecting) onConnect();
  });
}

function describeError(error: unknown): string {
  if (error instanceof EgressError) return error.message;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code ? `${code}: ${message}` : message;
}

/**
 * Build the `CONNECT` request buffer: ATYP by target shape, remote DNS for hostnames.
 *
 * @throws EgressError when a hostname does not fit the one-byte length field.
 */
function buildConnectRequest(target: { host: string; port: number }): Buffer {
  const family = nodeBuiltin<typeof Net>('node:net').isIP(target.host);
  const port = Buffer.alloc(2);
  port.writeUInt16BE(target.port, 0);
  if (family === 4) {
    return Buffer.concat([head(ATYP_IPV4), ipv4(target.host), port]);
  }
  if (family === 6) {
    return Buffer.concat([head(ATYP_IPV6), ipv6(target.host), port]);
  }
  const name = Buffer.from(target.host, 'utf8');
  if (name.length === 0 || name.length > DOMAIN_MAX_BYTES) {
    throw new EgressError(`socks5 target name must be 1-${DOMAIN_MAX_BYTES} bytes`);
  }
  return Buffer.concat([head(ATYP_DOMAIN), Buffer.from([name.length]), name, port]);
}

function head(atyp: number): Buffer {
  return Buffer.from([SOCKS_VERSION, COMMAND_CONNECT, 0x00, atyp]);
}

function ipv4(host: string): Buffer {
  return Buffer.from(host.split('.').map((part) => Number.parseInt(part, 10)));
}

function ipv6(host: string): Buffer {
  const groups = expandIpv6(host);
  const buffer = Buffer.alloc(16);
  groups.forEach((group, index) => buffer.writeUInt16BE(group, index * 2));
  return buffer;
}

/** Expand an IPv6 literal into its eight 16-bit groups (no zone id). */
function expandIpv6(host: string): number[] {
  const plain = host.split('%')[0] ?? host;
  const halves = plain.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  const groups = [...head, ...Array<string>(Math.max(0, missing)).fill('0'), ...tail];
  return groups.slice(0, 8).map((group) => Number.parseInt(group, 16) || 0);
}

async function negotiate(channel: SocketChannel, credentials?: Socks5Credentials): Promise<void> {
  const wantsAuth = Boolean(credentials?.username || credentials?.password);
  const greeting = wantsAuth
    ? Buffer.from([SOCKS_VERSION, 0x02, METHOD_NO_AUTH, METHOD_USERNAME_PASSWORD])
    : Buffer.from([SOCKS_VERSION, 0x01, METHOD_NO_AUTH]);
  await channel.write(greeting);
  const reply = await channel.read(2);
  const version = reply[0] as number;
  const method = reply[1] as number;
  if (version !== SOCKS_VERSION) throw new EgressError('proxy is not a SOCKS5 server');
  if (method === METHOD_UNACCEPTABLE) throw new EgressError('socks5 proxy rejected our methods');
  if (method === METHOD_USERNAME_PASSWORD) return authenticate(channel, credentials);
  if (method !== METHOD_NO_AUTH) throw new EgressError(`socks5 proxy chose method ${method}`);
  return undefined;
}

async function authenticate(
  channel: SocketChannel,
  credentials?: Socks5Credentials,
): Promise<void> {
  const user = Buffer.from(credentials?.username ?? '', 'utf8');
  const password = Buffer.from(credentials?.password ?? '', 'utf8');
  if (user.length > 255 || password.length > 255) {
    throw new EgressError('socks5 username and password must be at most 255 bytes');
  }
  await channel.write(
    Buffer.concat([
      Buffer.from([AUTH_VERSION, user.length]),
      user,
      Buffer.from([password.length]),
      password,
    ]),
  );
  const reply = await channel.read(2);
  if ((reply[1] as number) !== 0x00) throw new EgressError('socks5 authentication rejected');
}

async function requestTunnel(
  channel: SocketChannel,
  target: { host: string; port: number },
): Promise<void> {
  await channel.write(buildConnectRequest(target));
  const reply = await channel.read(4);
  const version = reply[0] as number;
  const code = reply[1] as number;
  const atyp = reply[3] as number;
  if (version !== SOCKS_VERSION) throw new EgressError('socks5 reply has a wrong version');
  if (code !== 0x00) {
    throw new EgressError(SOCKS5_REPLY_MESSAGES[code] ?? `socks5 reply ${code}`);
  }
  await consumeBoundAddress(channel, atyp);
}

/** Drain the BND.ADDR/BND.PORT the proxy echoes back on success. */
async function consumeBoundAddress(channel: SocketChannel, atyp: number): Promise<void> {
  if (atyp === ATYP_IPV4) {
    await channel.read(6);
    return;
  }
  if (atyp === ATYP_IPV6) {
    await channel.read(18);
    return;
  }
  if (atyp !== ATYP_DOMAIN) {
    throw new EgressError(`socks5 reply has an unknown address type ${atyp}`);
  }
  const length = (await channel.read(1))[0] as number;
  await channel.read(length + 2);
}

/**
 * Establish a SOCKS5 tunnel from `proxy` to `target`.
 *
 * @throws EgressError on any handshake failure (the node, not the key, is to blame).
 */
export async function openSocks5Tunnel(input: Socks5TunnelInput): Promise<Net.Socket> {
  const socket = await connectSocket(input.proxy, input.timeoutMs, input.signal);
  const channel = new SocketChannel(socket, input.timeoutMs, input.signal);
  try {
    await negotiate(channel, input.credentials);
    await requestTunnel(channel, input.target);
    return channel.detach();
  } catch (error) {
    socket.destroy();
    throw error instanceof EgressError ? error : new EgressError(describeError(error));
  }
}
