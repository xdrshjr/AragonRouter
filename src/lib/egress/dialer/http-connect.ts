import type * as Net from 'node:net';
import { EgressError } from '@/lib/egress/types';
import { SocketChannel, connectSocket } from './socks5';

/**
 * HTTP `CONNECT` tunneling for `http`-type proxy nodes.
 *
 * Every real upstream of this gateway is `https:`, so the code always CONNECTs and never
 * bothers with absolute-URI proxying: one branch fewer, one class of bug fewer. After the
 * `200` the socket is a transparent tunnel, which is exactly what the TLS layer expects.
 */

/** A proxy answer head larger than this is not a proxy answer: give up before buffering more. */
export const CONNECT_HEAD_MAX_BYTES = 8 * 1024;

export interface HttpConnectInput {
  proxy: { host: string; port: number };
  target: { host: string; port: number };
  credentials?: { username?: string; password?: string };
  signal?: AbortSignal;
  timeoutMs: number;
}

function basicAuth(credentials?: HttpConnectInput['credentials']): string | null {
  const username = credentials?.username;
  if (!username) return null;
  const password = credentials?.password ?? '';
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

/** The request head; `Host` is the target, not the proxy. */
export function buildConnectHead(input: HttpConnectInput): string {
  const authority = `${input.target.host}:${input.target.port}`;
  const lines = [
    `CONNECT ${authority} HTTP/1.1`,
    `Host: ${authority}`,
    'Proxy-Connection: keep-alive',
  ];
  const auth = basicAuth(input.credentials);
  if (auth) lines.push(`Proxy-Authorization: ${auth}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/** Read one CRLF-terminated head; leaves everything after it for the tunnel. */
async function readHead(channel: SocketChannel, maxBytes: number): Promise<string> {
  const bytes: number[] = [];
  while (bytes.length < maxBytes) {
    const [byte] = await channel.read(1);
    bytes.push(byte as number);
    const length = bytes.length;
    if (
      length >= 4 &&
      bytes[length - 4] === 0x0d &&
      bytes[length - 3] === 0x0a &&
      bytes[length - 2] === 0x0d &&
      bytes[length - 1] === 0x0a
    ) {
      return Buffer.from(bytes).toString('latin1');
    }
  }
  throw new EgressError(`proxy answer exceeds ${maxBytes} bytes`);
}

/** `HTTP/1.1 200 Connection established` -> `200`. */
export function parseConnectStatus(head: string): number {
  const line = head.split('\r\n')[0] ?? '';
  const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(line.trim());
  if (!match) throw new EgressError('proxy answered with an unparsable status line');
  return Number.parseInt(match[1] as string, 10);
}

/**
 * Run the CONNECT handshake and hand back the established tunnel.
 *
 * @throws EgressError for 407, any other non-200 answer, a malformed head or a timeout.
 */
export async function openHttpConnectTunnel(input: HttpConnectInput): Promise<Net.Socket> {
  const socket = await connectSocket(input.proxy, input.timeoutMs, input.signal);
  const channel = new SocketChannel(socket, input.timeoutMs, input.signal);
  try {
    await channel.write(Buffer.from(buildConnectHead(input), 'latin1'));
    const head = await readHead(channel, CONNECT_HEAD_MAX_BYTES);
    const status = parseConnectStatus(head);
    if (status === 407) throw new EgressError('proxy authentication required');
    if (status !== 200) throw new EgressError(`proxy rejected CONNECT: ${status}`);
    return channel.detach();
  } catch (error) {
    socket.destroy();
    if (error instanceof EgressError) throw error;
    throw new EgressError(error instanceof Error ? error.message : 'proxy CONNECT failed');
  }
}
