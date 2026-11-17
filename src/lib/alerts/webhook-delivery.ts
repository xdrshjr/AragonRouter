import type * as Crypto from 'node:crypto';
import type * as Dns from 'node:dns';
import type * as Http from 'node:http';
import type * as Https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isWebhookPrivateAllowed } from '@/lib/env';
import { redactSecrets } from '@/lib/upstream';
import { isBlockedAddress } from './ip-guard';
import { nodeBuiltin } from './node-builtins';
import { WebhookConfigError, assertHostAllowed } from './webhook-config';

export const DELIVERY_TIMEOUT_MS = 5_000;
export const PAYLOAD_MAX_BYTES = 4 * 1024;
const RESPONSE_READ_MAX_BYTES = 4 * 1024;

export interface WebhookPayload {
  id: string;
  event: string;
  createdAt: string;
  provider?: { id: string; name: string };
  /** Present only for an upstream of the media capability plane: the capability id. */
  capability?: string;
  pool?: Record<string, unknown>;
  text: string;
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  /** A short, URL-free reason code or message; `null` on success. */
  reason: string | null;
}

export interface TransportRequest {
  url: URL;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  lookup: LookupFunction;
}

/** Sends one prepared request and reports the status; injected by tests. */
export type WebhookTransport = (request: TransportRequest) => Promise<{ status: number }>;

type Resolver = (
  hostname: string,
  options: Dns.LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: Dns.LookupAddress[]) => void,
) => void;

const systemResolver: Resolver = (hostname, options, callback) =>
  nodeBuiltin<typeof Dns>('node:dns').lookup(hostname, options, callback);

/**
 * A `lookup` for `net.connect` that vets the addresses of the very resolution the socket
 * will use, so there is no gap for DNS rebinding. It resolves with `all: true` and fails
 * the connection when ANY answer is forbidden (never "pick a good one"), and answers in
 * whichever shape the caller asked for: Node's happy-eyeballs passes `all: true`.
 */
export function createGuardedLookup(
  allowPrivate: boolean,
  resolver: Resolver = systemResolver,
): LookupFunction {
  return ((hostname, options, callback) => {
    const wantsAll = typeof options === 'object' && options !== null && options.all === true;
    const family = typeof options === 'number' ? options : (options?.family ?? 0);
    resolver(hostname, { family: family as 0 | 4 | 6, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 4);
      const policy = { allowPrivate };
      const forbidden = addresses.some((entry) => isBlockedAddress(entry.address, policy));
      if (forbidden || addresses.length === 0) {
        const blocked = Object.assign(new Error('blocked_address'), { code: 'EBLOCKED' });
        return callback(blocked as NodeJS.ErrnoException, '', 4);
      }
      if (wantsAll) return (callback as unknown as AllCallback)(null, addresses);
      const [first] = addresses as [Dns.LookupAddress];
      return callback(null, first.address, first.family);
    });
  }) as LookupFunction;
}

type AllCallback = (error: null, addresses: Dns.LookupAddress[]) => void;

/** The production transport: node:http(s) with the guarded lookup, no redirects, no proxy. */
export const nodeTransport: WebhookTransport = (request) =>
  new Promise((resolve, reject) => {
    const client =
      request.url.protocol === 'https:'
        ? nodeBuiltin<typeof Https>('node:https')
        : nodeBuiltin<typeof Http>('node:http');
    const outgoing = client.request(
      request.url,
      {
        method: 'POST',
        headers: { ...request.headers, 'content-length': Buffer.byteLength(request.body) },
        lookup: request.lookup,
        agent: false,
      },
      (response) => {
        let read = 0;
        response.on('data', (chunk: Buffer) => {
          read += chunk.length;
          if (read >= RESPONSE_READ_MAX_BYTES) response.destroy();
        });
        const done = (): void => resolve({ status: response.statusCode ?? 0 });
        response.once('end', done);
        response.once('close', done);
        response.once('error', done);
      },
    );
    outgoing.setTimeout(request.timeoutMs, () => outgoing.destroy(new Error('timeout')));
    outgoing.once('error', reject);
    outgoing.end(request.body);
  });

/** `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>` */
export function signPayload(secret: string, body: string, nowMs: number): string {
  const stamp = Math.floor(nowMs / 1000);
  const digest = nodeBuiltin<typeof Crypto>('node:crypto')
    .createHmac('sha256', secret).update(`${stamp}.${body}`, 'utf8').digest('hex');
  return `t=${stamp},v1=${digest}`;
}

/** Serialise within the size cap by shortening `text` first: the rest is fixed-size data. */
export function encodePayload(payload: WebhookPayload): string {
  let body = JSON.stringify(payload);
  if (Buffer.byteLength(body) <= PAYLOAD_MAX_BYTES) return body;
  body = JSON.stringify({ ...payload, text: payload.text.slice(0, 200) });
  return body;
}

function describeFailure(error: unknown, secret: string): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (message === 'timeout') return 'timeout';
  if (message === 'blocked_address' || code === 'EBLOCKED') return 'blocked_address';
  return redactSecrets(code ? `network_error:${code}` : 'network_error', [secret]).slice(0, 120);
}

export interface DeliverOptions {
  transport?: WebhookTransport;
  now?: number;
  allowPrivate?: boolean;
  resolver?: Resolver;
}

/**
 * POST one signed JSON event. Never throws: every failure is a `DeliveryResult` whose
 * `reason` is safe to store and show (it never contains the URL or the secret).
 */
export async function deliverWebhook(
  target: { url: string; secret: string },
  payload: WebhookPayload,
  options: DeliverOptions = {},
): Promise<DeliveryResult> {
  const allowPrivate = options.allowPrivate ?? isWebhookPrivateAllowed();
  const now = options.now ?? Date.now();
  let url: URL;
  try {
    url = new URL(target.url);
    if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) {
      return { ok: false, status: null, reason: 'scheme_not_allowed' };
    }
    assertHostAllowed(url.hostname, allowPrivate);
  } catch (error) {
    const reason = error instanceof WebhookConfigError ? 'blocked_address' : 'invalid_url';
    return { ok: false, status: null, reason };
  }
  const body = encodePayload(payload);
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'AragonRouter-Alerts/1',
    'x-aragon-signature': signPayload(target.secret, body, now),
  };
  const transport = options.transport ?? nodeTransport;
  try {
    const { status } = await transport({
      url,
      headers,
      body,
      timeoutMs: DELIVERY_TIMEOUT_MS,
      lookup: createGuardedLookup(allowPrivate, options.resolver),
    });
    if (status >= 200 && status < 300) return { ok: true, status, reason: null };
    const reason = status >= 300 && status < 400 ? 'redirect_not_followed' : `http_${status}`;
    return { ok: false, status, reason };
  } catch (error) {
    return { ok: false, status: null, reason: describeFailure(error, target.secret) };
  }
}
