import type * as Http from 'node:http';
import type * as Stream from 'node:stream';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { EgressError } from '@/lib/egress/types';
import { hasNullBodyStatus } from '@/lib/upstream';

/**
 * `http.IncomingMessage` -> `Response`, so the dialed path returns exactly the shape `fetch`
 * returns and `proxy.ts` / `route-relay.ts` need no branch of their own.
 *
 * Four constraints that are not negotiable:
 *
 *  1. **No body on 204/205/304**: `new Response(body, {status: 204})` throws, so those
 *     statuses answer with `null` after draining the stream.
 *  2. **Faithful header mapping only.** The real stripping (content-encoding,
 *     content-length, transfer-encoding, connection, set-cookie) happens in
 *     `buildClientHeaders(upstream, stream)` in `proxy.ts`, which knows whether the answer
 *     is streamed. Calling it from here would lose that bit and mislabel SSE as JSON.
 *  3. **No `url`.** The constructed `Response.url` is `''`; every consumer of a relay
 *     response reads only `status`/`statusText`/`headers`/`body`/`ok`.
 *  4. **A compressed body is a failure, not a stream.** This path never offers
 *     `accept-encoding`, so a `content-encoding` answer means something between us and the
 *     upstream rewrote the exchange; passing those bytes through as if they were JSON
 *     would surface as "invalid JSON from upstream" in the console.
 */

/** `identity` and an empty value both mean "not compressed". */
export function isCompressedEncoding(value: string | undefined | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && normalized !== 'identity';
}

/**
 * Fail the request when the upstream compressed a body nobody negotiated.
 *
 * @throws EgressError so the relay treats it like any other failed node attempt.
 */
export function assertPlainBody(message: Http.IncomingMessage): void {
  const encoding = message.headers['content-encoding'];
  const value = Array.isArray(encoding) ? encoding.join(',') : encoding;
  if (!isCompressedEncoding(value)) return;
  message.destroy();
  throw new EgressError('upstream sent a compressed body on an unnegotiated request');
}

/** Map Node's header bag (`string | string[] | undefined`) onto `Headers`. */
export function toHeaders(message: Http.IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const entry of value) headers.append(name, entry);
    } else {
      headers.append(name, value);
    }
  }
  return headers;
}

/**
 * Convert one upstream answer; see the module note for the four constraints.
 *
 * @throws EgressError when the body is compressed (see {@link assertPlainBody}).
 */
export function toWebResponse(message: Http.IncomingMessage): Response {
  assertPlainBody(message);
  const status = message.statusCode ?? 502;
  const statusText = message.statusMessage ?? '';
  const headers = toHeaders(message);
  if (hasNullBodyStatus(status)) {
    message.resume();
    return new Response(null, { status, statusText, headers });
  }
  const stream = nodeBuiltin<typeof Stream>('node:stream');
  const body = stream.Readable.toWeb(message) as ReadableStream<Uint8Array>;
  return new Response(body, { status, statusText, headers });
}
