import type * as Http from 'node:http';
import type * as Https from 'node:https';
import type * as Net from 'node:net';
import { isBlockedAddress } from '@/lib/alerts/ip-guard';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { createGuardedLookup } from '@/lib/alerts/webhook-delivery';
import {
  getAirportSubscriptionMaxBytes,
  getAirportSyncTimeoutMs,
  isAirportPrivateAllowed,
} from '@/lib/env';

/**
 * Fetching one subscription URL, safely.
 *
 * **This does not use `fetch`.** A wire-level SSRF guard has exactly one reliable hook:
 * the `lookup` option of `node:http(s).request`. Global `fetch` (undici) has none, and
 * "resolve first, then fetch" leaves a rebinding window plus a guard that is merely a
 * suggestion. The transport is therefore the same zero-dependency shape
 * `alerts/webhook-delivery.ts` already uses; only the injectable seam differs
 * (`transport`, not `fetchImpl`).
 */

export const SUBSCRIPTION_URL_MAX_LENGTH = 2048;
export const SUBSCRIPTION_USER_AGENT = 'AragonRouter/0.1 (+subscription-sync)';

export interface SubscriptionUserInfo {
  uploadBytes: number | null;
  downloadBytes: number | null;
  totalBytes: number | null;
  /** `expire` is unix *seconds*; converted to epoch milliseconds. */
  expiresAt: number | null;
}

export interface SubscriptionFetchResult {
  body: string;
  contentType: string | null;
  userinfo: SubscriptionUserInfo | null;
  bytes: number;
  /** Set on a 3xx: the caller fails the sync but can explain why. */
  redirectLocation: string | null;
}

/** Everything a transport needs to perform one guarded request. */
export interface TransportGuard {
  url: URL;
  allowPrivate: boolean;
  lookup: Net.LookupFunction;
  maxBytes: number;
  timeoutMs: number;
}

/** The injectable seam; production is {@link nodeSubscriptionTransport}. */
export type SubscriptionTransport = (
  url: string,
  guard: TransportGuard,
) => Promise<SubscriptionFetchResult>;

/** A fetch failure whose message is already safe to show (no URL, no token). */
export class SubscriptionFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SubscriptionFetchError';
  }
}

/** Query keys that carry a credential; their values never survive. */
const SENSITIVE_QUERY_KEYS: readonly string[] = ['token', 'sub', 'key', 'password', 'passwd', 'auth'];

/**
 * The redacted form of a subscription URL: `https://host/path?token=[redacted]`.
 *
 * Used for the stored hint, for every message and for anything a log line could pick up.
 */
export function redactSubscriptionUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return '[redacted subscription url]';
  }
  const params = new URLSearchParams();
  url.searchParams.forEach((value, key) => {
    const sensitive = SENSITIVE_QUERY_KEYS.includes(key.toLowerCase());
    params.set(key, sensitive ? '[redacted]' : value.length > 0 ? value : '');
  });
  const query = params.toString();
  return `${url.origin}${url.pathname}${query.length > 0 ? `?${query}` : ''}`;
}

/** `upload=1; download=2; total=3; expire=1795405466` */
export function parseSubscriptionUserInfo(header: string | null | undefined): SubscriptionUserInfo | null {
  if (typeof header !== 'string' || header.trim().length === 0) return null;
  const fields = new Map<string, number>();
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim().toLowerCase();
    const value = Number.parseInt(part.slice(separator + 1).trim(), 10);
    if (Number.isFinite(value)) fields.set(key, value);
  }
  if (fields.size === 0) return null;
  const expire = fields.get('expire');
  return {
    uploadBytes: fields.get('upload') ?? null,
    downloadBytes: fields.get('download') ?? null,
    totalBytes: fields.get('total') ?? null,
    expiresAt: expire && expire > 0 ? expire * 1000 : null,
  };
}

/**
 * Validate a subscription URL and resolve nothing yet.
 *
 * Two stages, and the split matters: {@link isBlockedAddress} answers `true` for anything
 * that is not an IP literal, so calling it on a *domain* would reject every subscription.
 * Stage 1 therefore only vets literals; stage 2 is the guarded lookup inside the transport,
 * which vets the very addresses the socket will use.
 *
 * @throws SubscriptionFetchError when the URL is unacceptable for any reason.
 */
export function assertSubscriptionUrl(raw: string, allowPrivate: boolean): URL {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) throw new SubscriptionFetchError('subscription URL is required');
  if (text.length > SUBSCRIPTION_URL_MAX_LENGTH) {
    throw new SubscriptionFetchError(
      `subscription URL must be at most ${SUBSCRIPTION_URL_MAX_LENGTH} characters`,
    );
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new SubscriptionFetchError('subscription URL is not a valid absolute URL');
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) {
    throw new SubscriptionFetchError('subscription URL must use https');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new SubscriptionFetchError('subscription URL must not embed a username or password');
  }
  if (url.hash.length > 0) {
    throw new SubscriptionFetchError('subscription URL must not carry a fragment');
  }
  const net = nodeBuiltin<typeof Net>('node:net');
  // `URL.hostname` keeps the brackets of an IPv6 literal and `net.isIP('[::1]')` is 0, so
  // without stripping them the literal stage would skip every IPv6 URL and leave the
  // always-blocked link-local family (fe80::/10) to the guarded lookup alone.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) !== 0 && isBlockedAddress(host, { allowPrivate })) {
    throw new SubscriptionFetchError('subscription URL points at a blocked address');
  }
  return url;
}

/** Turn a transport failure into a message that never contains the URL. */
function describeTransportError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SubscriptionFetchError) return message;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'EBLOCKED' || message.includes('blocked_address')) {
    return 'subscription URL resolves to a blocked address';
  }
  if (code) return `subscription fetch failed (${code})`;
  return 'subscription fetch failed';
}

interface ReadState {
  chunks: Buffer[];
  bytes: number;
}

/** Read a response body with a hard byte budget, aborting the moment it is exceeded. */
function readBody(
  response: Http.IncomingMessage,
  request: Http.ClientRequest,
  maxBytes: number,
): Promise<{ text: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const state: ReadState = { chunks: [], bytes: 0 };
    response.on('data', (chunk: Buffer) => {
      state.bytes += chunk.length;
      if (state.bytes > maxBytes) {
        request.destroy();
        reject(new SubscriptionFetchError(`subscription body exceeds ${maxBytes} bytes`));
        return;
      }
      state.chunks.push(chunk);
    });
    response.on('end', () => {
      resolve({ text: Buffer.concat(state.chunks).toString('utf8'), bytes: state.bytes });
    });
    response.on('error', (error: Error) => reject(new SubscriptionFetchError(describeTransportError(error))));
  });
}

function describeError(error: unknown): string {
  return describeTransportError(error);
}

/** The production transport: guarded lookup, no redirects, no proxy, hard limits. */
export const nodeSubscriptionTransport: SubscriptionTransport = (url, guard) =>
  new Promise<SubscriptionFetchResult>((resolve, reject) => {
    const client =
      guard.url.protocol === 'https:'
        ? nodeBuiltin<typeof Https>('node:https')
        : nodeBuiltin<typeof Http>('node:http');
    const request = client.request(
      guard.url,
      {
        method: 'GET',
        headers: {
          'user-agent': SUBSCRIPTION_USER_AGENT,
          accept: '*/*',
          'accept-encoding': 'identity',
        },
        lookup: guard.lookup,
        agent: false,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const userinfo = parseSubscriptionUserInfo(
          headerText(response.headers['subscription-userinfo']),
        );
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({
            body: '',
            contentType: null,
            userinfo,
            bytes: 0,
            redirectLocation: typeof response.headers.location === 'string' ? response.headers.location : '',
          });
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          reject(new SubscriptionFetchError(`subscription returned HTTP ${status}`));
          return;
        }
        readBody(response, request, guard.maxBytes).then(
          ({ text, bytes }) => {
            resolve({
              body: text,
              contentType: response.headers['content-type'] ?? null,
              userinfo,
              bytes,
              redirectLocation: null,
            });
          },
          (error: unknown) => reject(error instanceof Error ? error : new SubscriptionFetchError(describeError(error))),
        );
      },
    );
    request.setTimeout(guard.timeoutMs, () => {
      request.destroy(new SubscriptionFetchError('subscription fetch timed out'));
    });
    request.on('error', (error) => reject(new SubscriptionFetchError(describeError(error))));
    request.end();
  });

function headerText(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value.join('; ');
  return null;
}

/**
 * Fetch and parse the metadata of one subscription.
 *
 * @param transport test seam; production uses {@link nodeSubscriptionTransport}.
 * @throws SubscriptionFetchError for a blocked address, a redirect, an oversized body,
 *   a timeout or a non-2xx answer - always with a message that is safe to show.
 */
export async function fetchSubscription(
  url: string,
  transport: SubscriptionTransport = nodeSubscriptionTransport,
): Promise<SubscriptionFetchResult> {
  const allowPrivate = isAirportPrivateAllowed();
  const parsed = assertSubscriptionUrl(url, allowPrivate);
  const guard: TransportGuard = {
    url: parsed,
    allowPrivate,
    lookup: createGuardedLookup(allowPrivate),
    maxBytes: getAirportSubscriptionMaxBytes(),
    timeoutMs: getAirportSyncTimeoutMs(),
  };
  const result = await transport(parsed.toString(), guard);
  if (result.redirectLocation !== null) {
    throw new SubscriptionFetchError('subscription URL returned a redirect (not followed)');
  }
  return result;
}
