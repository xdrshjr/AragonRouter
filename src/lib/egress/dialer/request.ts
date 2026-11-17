import type * as Http from 'node:http';
import type * as Https from 'node:https';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { EgressError, type EgressNode } from '@/lib/egress/types';
import { toWebResponse } from './adapt';
import { DIAL_TIMEOUT_MS, getLaneAgent, getNodeAgent } from './agent';

/**
 * The one function that turns "send this request" into "send it through this node".
 *
 * It returns a `Response` with the same observable shape `fetch` returns (see `adapt.ts`) and
 * throws {@link EgressError} for everything that happened before response headers existed:
 * a refused tunnel, a SOCKS5 rejection, a TLS failure, a compression the request never
 * negotiated. Only that error type makes the relay blame the node and try the next one.
 */

/** A request that leaves through one node of the built-in engine. */
export interface NodeRoute {
  kind: 'node';
  node: EgressNode;
  /** Plaintext credential, used for this dial only; never logged, never stored. */
  credential: string | null;
}

/** A request that leaves through one lane of the core engine. */
export interface LaneRoute {
  kind: 'lane';
  /** Local SOCKS port of the lane (`AIRPORT_CORE_API_PORT + 1 + index`). */
  port: number;
  /** Bumped whenever the lane is re-pointed at another node, invalidating its sockets. */
  generation: number;
}

export type RequestRoute = NodeRoute | LaneRoute;

export interface NodeRequestInput {
  route: RequestRoute;
  url: string;
  method: string;
  headers: Headers;
  body: string | Uint8Array | null;
  signal?: AbortSignal | null;
  /** Connection and idle timeout; the response body is never cut short by it. */
  timeoutMs?: number;
}

/** Hop-by-hop / negotiation headers this path must not forward. */
const DROPPED_REQUEST_HEADERS: readonly string[] = [
  'accept-encoding',
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
];

/**
 * Convert the inbound `Headers` into what Node should send.
 *
 * `accept-encoding` is dropped on purpose: Node's http client would then receive a
 * compressed body it never offered to decode (there is no undici in this path).
 */
export function toRequestHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    const key = name.toLowerCase();
    if (DROPPED_REQUEST_HEADERS.includes(key)) return;
    out[key] = value;
  });
  return out;
}

function toBodyBuffer(body: string | Uint8Array | null): Buffer | null {
  if (body === null) return null;
  return typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

/**
 * Everything before headers is a tunnel problem: blame the node, never the key.
 *
 * `requestSent` records whether the request had already left for the socket. It cannot make
 * the failure a different one, only tell the caller that the upstream may have seen it.
 */
function toEgressError(error: unknown, requestSent: boolean): Error {
  if (error instanceof EgressError) {
    // An answer the adapter refused (a compressed body) was built without knowing whether the
    // request had left; the caller does, and a paid call must not be repeated on that basis.
    const isUnderstated = requestSent && !error.requestSent;
    return isUnderstated ? new EgressError(error.message, { requestSent }) : error;
  }
  if (isAbort(error)) return error as Error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return new EgressError(code ? `${code}: ${message}` : message, { requestSent });
}

function selectAgent(
  route: RequestRoute,
  secure: boolean,
): Http.Agent | Https.Agent {
  if (route.kind === 'lane') return getLaneAgent(route.port, route.generation, secure);
  return getNodeAgent(route.node, route.credential, secure);
}

/** Build the per-request closure `node:http(s)` needs. */
function sendOnce(
  input: NodeRequestInput,
  url: URL,
  headers: Record<string, string>,
  body: Buffer | null,
): Promise<Response> {
  const secure = url.protocol === 'https:';
  const client = secure
    ? nodeBuiltin<typeof Https>('node:https')
    : nodeBuiltin<typeof Http>('node:http');
  const agent = selectAgent(input.route, secure);
  const timeoutMs = input.timeoutMs ?? DIAL_TIMEOUT_MS;
  return new Promise<Response>((resolve, reject) => {
    const request = client.request(
      {
        protocol: url.protocol,
        host: url.hostname,
        port: url.port ? Number.parseInt(url.port, 10) : secure ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method: input.method,
        headers,
        agent,
      },
      (message) => {
        cleanup();
        try {
          resolve(toWebResponse(message));
        } catch (error) {
          message.destroy();
          // Headers arrived, so the upstream has certainly seen the request.
          reject(toEgressError(error, true));
        }
      },
    );
    // `finish` fires once the last byte of the request is written to the socket. With a
    // tunnelling agent the socket only exists after the tunnel is up, so a dial or handshake
    // failure never gets here - exactly the line between "blame the node, retry" and "the
    // upstream may already have the request".
    let requestSent = false;
    request.once('finish', () => {
      requestSent = true;
    });
    const onAbort = (): void => {
      request.destroy(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    };
    const cleanup = (): void => {
      input.signal?.removeEventListener('abort', onAbort);
    };
    request.setTimeout(timeoutMs, () => {
      request.destroy(new EgressError('egress request timed out', { requestSent }));
    });
    request.on('error', (error) => {
      cleanup();
      reject(toEgressError(error, requestSent));
    });
    if (input.signal) {
      if (input.signal.aborted) {
        onAbort();
        return;
      }
      input.signal.addEventListener('abort', onAbort, { once: true });
    }
    if (body) request.write(body);
    request.end();
  });
}

/**
 * Send one request through one node and return a `fetch`-shaped answer.
 *
 * @throws EgressError when the tunnel or the TLS handshake failed, or when the answer
 *   arrived compressed (see `adapt.ts`).
 */
export function requestThroughNode(input: NodeRequestInput): Promise<Response> {
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    return Promise.reject(new EgressError(`egress target is not a valid URL`));
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return Promise.reject(new EgressError(`egress target must be http(s), got ${url.protocol}`));
  }
  const headers = toRequestHeaders(input.headers);
  return sendOnce(input, url, headers, toBodyBuffer(input.body));
}
