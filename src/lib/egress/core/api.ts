import { EgressError } from '@/lib/egress/types';

/**
 * Client of the mihomo Clash RESTful API, reachable on loopback only.
 *
 * Three rules hold everywhere in this file:
 *  1. `fetch` directly - going through `upstreamFetch` would route the gateway's own control
 *     traffic through the very pool it is trying to control.
 *  2. The secret travels in the `Authorization` header and **never** into a message, a log
 *     line or a thrown error: those end up in the console and in `request_logs`.
 *  3. Every non-2xx is an `EgressError` with the port and the path, so "the core is not
 *     running" is distinguishable from "the node failed" at the call site.
 */

export const CORE_API_DEFAULT_TIMEOUT_MS = 5_000;

export interface CoreApiTarget {
  port: number;
  secret: string;
  timeoutMs?: number;
  /** Injection point for the tests; production always uses the global `fetch`. */
  fetchImpl?: typeof fetch;
}

interface CoreRequest {
  method: 'GET' | 'PUT' | 'POST';
  path: string;
  body?: unknown;
}

function describeTarget(target: CoreApiTarget): string {
  return `127.0.0.1:${target.port}`;
}

function coreUrl(target: CoreApiTarget, path: string): string {
  return `http://${describeTarget(target)}${path}`;
}

function reasonOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Perform one call and decode the JSON body (`null` for an empty one).
 *
 * @throws EgressError on a non-2xx answer, a transport error or an undecodable body.
 */
async function callCore(target: CoreApiTarget, request: CoreRequest): Promise<unknown> {
  const fetchImpl = target.fetchImpl ?? fetch;
  const label = `${request.method} ${request.path.split('?')[0]}`;
  let response: Response;
  try {
    response = await fetchImpl(coreUrl(target, request.path), {
      method: request.method,
      headers: {
        Authorization: `Bearer ${target.secret}`,
        Accept: 'application/json',
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(target.timeoutMs ?? CORE_API_DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = reasonOf(error);
    throw new EgressError(
      `core api ${label} failed on ${describeTarget(target)}: ${reason}`,
    );
  }
  if (!response.ok) {
    throw new EgressError(
      `core api ${label} answered ${response.status} on ${describeTarget(target)}`,
    );
  }
  const text = await response.text();
  if (text.trim().length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EgressError(`core api ${label} returned a body that is not JSON`);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Version string reported by the running core, e.g. `v1.18.0`. */
export async function coreVersion(target: CoreApiTarget): Promise<string> {
  const payload = asRecord(await callCore(target, { method: 'GET', path: '/version' }));
  const version = payload?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new EgressError(`core api GET /version returned no version on ${describeTarget(target)}`);
  }
  return version;
}

/** Names of the proxies the core knows; includes the built-in `DIRECT`/`REJECT` entries. */
export async function coreProxies(target: CoreApiTarget): Promise<string[]> {
  const payload = asRecord(await callCore(target, { method: 'GET', path: '/proxies' }));
  const proxies = asRecord(payload?.proxies);
  return proxies ? Object.keys(proxies) : [];
}

/**
 * Point a `select` group (one lane) at a proxy.
 *
 * Only connections created after this call leave through the new node, which is why
 * `lanes.ts` bumps the lane generation and drops the lane's agents right afterwards.
 */
export async function selectCoreProxy(
  group: string,
  proxyName: string,
  target: CoreApiTarget,
): Promise<void> {
  await callCore(target, {
    method: 'PUT',
    path: `/proxies/${encodeURIComponent(group)}`,
    body: { name: proxyName },
  });
}

/** Ask the core to hot-reload the configuration at `configPath`. */
export async function applyCoreConfig(configPath: string, target: CoreApiTarget): Promise<void> {
  await callCore(target, {
    method: 'PUT',
    path: '/configs?force=true',
    body: { path: configPath },
  });
}

/**
 * Measure one node's latency through the core's own `/delay` probe.
 *
 * A failed measurement is data, not an exception: the caller records it as a node failure,
 * so every error path answers `{ok:false}` with a message.
 */
export async function measureCoreDelay(
  proxyName: string,
  probeUrl: string,
  timeoutMs: number,
  target: CoreApiTarget,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const query =
    `?url=${encodeURIComponent(probeUrl)}&timeout=${Math.max(1, Math.trunc(timeoutMs))}`;
  // The core enforces its own deadline; the HTTP call is given a little longer so the core's
  // answer ("timeout") is what we report instead of our own abort.
  const apiTarget: CoreApiTarget = { ...target, timeoutMs: target.timeoutMs ?? timeoutMs + 2_000 };
  try {
    const payload = asRecord(
      await callCore(apiTarget, {
        method: 'GET',
        path: `/proxies/${encodeURIComponent(proxyName)}/delay${query}`,
      }),
    );
    const delay = payload?.delay;
    if (typeof delay !== 'number' || !Number.isFinite(delay)) {
      return { ok: false, latencyMs: 0, message: 'core api reported no delay for this node' };
    }
    if (delay <= 0) {
      // mihomo answers `delay: 0` for "the probe did not get through".
      return {
        ok: false,
        latencyMs: 0,
        message: 'core reported no reachable path to the probe url',
      };
    }
    return { ok: true, latencyMs: Math.round(delay), message: '' };
  } catch (error) {
    return { ok: false, latencyMs: 0, message: reasonOf(error).slice(0, 300) };
  }
}
