import { getRelayTimeoutMs } from '@/lib/env';
import { getEgressCoreMode } from '@/lib/env';
import { leaseLane } from '@/lib/egress/core/lanes';
import { openNodeCredential } from '@/lib/egress/nodes/repository';
import { requestThroughNode, type RequestRoute } from '@/lib/egress/dialer/request';
import {
  DIRECT_ATTEMPT, EgressEngineError, EgressError, type EgressAttempt,
} from '@/lib/egress/types';

/**
 * The single egress entry point of the relay.
 *
 * Every upstream call in this gateway goes through {@link upstreamFetch}, and the default is
 * `{kind:'direct'}` - exactly the global `fetch` behaviour this code had before the feature.
 * That default is what keeps the change additive: a request whose provider has no airport
 * binding cannot even reach the dialer.
 */

export interface UpstreamFetchOptions {
  /** Test seam; production uses the global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Where the request leaves from; absent means "the server's own IP", as before. */
  egress?: EgressAttempt;
  /** Falls back to `init.signal`: the four existing call sites put the merged signal there. */
  signal?: AbortSignal | null;
  /** Connection/idle timeout on the dialed path; the response body is never cut short. */
  timeoutMs?: number;
}

/** Resolve the dial route for one node attempt, loading the one secret it needs. */
function routeForNode(attempt: Extract<EgressAttempt, { kind: 'node' }>): RequestRoute {
  let credential: string | null;
  try {
    credential = openNodeCredential(attempt.node.id);
  } catch {
    // An undecryptable credential is the node's problem, not the client's: switch nodes.
    throw new EgressError('the stored credential of this node cannot be decrypted');
  }
  return { kind: 'node', node: attempt.node, credential };
}

/**
 * Send one upstream request from the position the plan chose.
 *
 * Three outcomes, and the relay depends on the distinction: a `Response`, an
 * {@link EgressError} (the tunnel failed - blame the node and try the next one) or any other
 * error (kept as-is so `describeFetchError` keeps its current meaning).
 *
 * @throws EgressError when the tunnel, the TLS handshake or the lane lease failed.
 */
export async function upstreamFetch(
  url: string,
  init: RequestInit,
  options: UpstreamFetchOptions = {},
): Promise<Response> {
  const attempt = options.egress ?? DIRECT_ATTEMPT;
  const signal = options.signal ?? init.signal ?? null;
  if (attempt.kind === 'direct') {
    const fetchImpl = options.fetchImpl ?? fetch;
    return fetchImpl(url, { ...init, signal });
  }
  const timeoutMs = options.timeoutMs ?? getRelayTimeoutMs();
  if (attempt.engine === 'core' && getEgressCoreMode() !== 'mihomo') {
    throw new EgressEngineError('the egress core is not enabled, so core nodes cannot be dialed');
  }
  const lease =
    attempt.engine === 'core'
      ? await leaseLane(attempt.node)
      : null;
  try {
    return await requestThroughNode({
      route:
        lease === null
          ? routeForNode(attempt)
          : { kind: 'lane', port: lease.port, generation: lease.generation },
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers ?? {}),
      body: typeof init.body === 'string' || init.body instanceof Uint8Array ? init.body : null,
      signal,
      timeoutMs,
    });
  } finally {
    // The tunnel is already established and the lane connection is never reused, so the
    // lease ends here instead of pinning a lane for the whole (possibly streaming) body.
    lease?.release();
  }
}
