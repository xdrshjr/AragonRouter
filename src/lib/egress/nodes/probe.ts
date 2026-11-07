import type * as Net from 'node:net';
import { queryAll } from '@/lib/db';
import { getAirportProbeTimeoutMs, getAirportProbeUrl } from '@/lib/env';
import { measureCoreDelay } from '@/lib/egress/core/api';
import { coreApiTarget, readCoreStatus } from '@/lib/egress/core/process';
import { dialThroughProxy, proxyForNode, startTls } from '@/lib/egress/dialer/agent';
import {
  EgressError,
  type EgressNode,
  type NodeProbeResult,
} from '@/lib/egress/types';
import { openNodeCredential, toEgressNode, requireNodeRow } from './repository';
import { describeNodeFailure, healthForLatency, recordProbeResult } from './state';
import { engineForProtocol } from './validation';

/**
 * Node health probes: the thing that makes "look at the health" and "test automatically" real.
 *
 * Two implementations, one contract:
 *  - **builtin** - build the real tunnel to the probe URL's host and send one HTTP request;
 *    the latency is measured to the first response byte, so a node that completes a SOCKS
 *    handshake but cannot carry traffic is not reported as healthy;
 *  - **core** - ask the Clash API for `/proxies/<name>/delay`, which is the same measurement
 *    the core itself uses to pick a node.
 *
 * A probe never changes `enabled`: a node whose subscription host is briefly unreachable must
 * not silently disappear from the pool the operator configured.
 */

/** Probes currently in flight, so a double click answers 409 instead of dialing twice. */
const inFlight = new Set<string>();

export function isProbeRunning(nodeId: string): boolean {
  return inFlight.has(nodeId);
}

export function beginProbe(nodeId: string): boolean {
  if (inFlight.has(nodeId)) return false;
  inFlight.add(nodeId);
  return true;
}

export function endProbe(nodeId: string): void {
  inFlight.delete(nodeId);
}

interface ProbeEndpoint {
  host: string;
  port: number;
  path: string;
  secure: boolean;
}

/** Split the configured probe URL into the pieces a raw HTTP request needs. */
export function probeEndpoint(url: string = getAirportProbeUrl()): ProbeEndpoint {
  const parsed = new URL(url);
  const secure = parsed.protocol === 'https:';
  return {
    host: parsed.hostname,
    port: parsed.port ? Number.parseInt(parsed.port, 10) : secure ? 443 : 80,
    path: `${parsed.pathname}${parsed.search}`,
    secure,
  };
}

/**
 * Send one minimal GET over an established tunnel and time the first status byte.
 *
 * A bare `CONNECT` success is not enough evidence: a node can complete the handshake and
 * then drop every payload byte, which is exactly the failure an operator opens this panel to
 * see.
 */
function requestThroughTunnel(
  socket: Net.Socket,
  endpoint: ProbeEndpoint,
  timeoutMs: number,
  requestHost: string,
): Promise<number> {
  const startedAt = Date.now();
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new EgressError('probe timed out'));
    }, timeoutMs);
    const finish = (error: Error | null, latency = 0): void => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
      if (error) reject(error);
      else resolve(latency);
    };
    const onData = (chunk: Buffer): void => finish(null, Date.now() - startedAt);
    const onError = (error: Error): void => finish(new EgressError(describeNodeFailure(error)));
    const onClose = (): void => finish(new EgressError('probe connection closed before a reply'));
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    const head = [
      `GET ${endpoint.path || '/'} HTTP/1.1`,
      `Host: ${requestHost}`,
      'Connection: close',
      'User-Agent: AragonRouter/0.1 (+airport-probe)',
      '',
      '',
    ].join('\r\n');
    socket.write(head);
  }).finally(() => {
    socket.destroy();
  }) as Promise<number>;
}

/** Walk the whole built-in path: proxy handshake, TLS if needed, one request. */
async function probeViaBuiltin(
  node: EgressNode,
  endpoint: ProbeEndpoint,
  timeoutMs: number,
): Promise<NodeProbeResult> {
  const credential = openNodeCredential(node.id);
  const proxy = proxyForNode(node, credential);
  const startedAt = Date.now();
  try {
    let socket = await dialThroughProxy(
      proxy,
      { host: endpoint.host, port: endpoint.port },
      { timeoutMs, secure: false },
    );
    if (endpoint.secure) socket = await startTls(socket, { host: endpoint.host, port: endpoint.port }, timeoutMs);
    const latencyMs = await requestThroughTunnel(socket, endpoint, timeoutMs, endpoint.host);
    return {
      ok: true,
      latencyMs: latencyMs > 0 ? latencyMs : Date.now() - startedAt,
      health: healthForLatency(latencyMs || Date.now() - startedAt),
      message: 'ok',
      source: 'builtin',
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      health: 'failing',
      message: describeNodeFailure(error),
      source: 'builtin',
    };
  }
}

/** Ask the core the same question it asks itself when it picks an outbound. */
async function probeViaCore(
  node: EgressNode,
  timeoutMs: number,
  probeUrl: string,
): Promise<NodeProbeResult> {
  const status = readCoreStatus();
  const target = status.running ? coreApiTarget() : null;
  if (!target) {
    return {
      ok: false,
      latencyMs: 0,
      health: null,
      message: 'the egress core is not running',
      source: 'core',
    };
  }
  if (!node.coreName) {
    return { ok: false, latencyMs: 0, health: null, message: 'node has no core name', source: 'core' };
  }
  const measured = await measureCoreDelay(node.coreName, probeUrl, timeoutMs, {
    port: target.port,
    secret: target.secret,
    timeoutMs,
  });
  if (!measured.ok || measured.latencyMs <= 0) {
    return {
      ok: false,
      latencyMs: measured.latencyMs,
      health: 'failing',
      message: measured.message,
      source: 'core',
    };
  }
  return {
    ok: true,
    latencyMs: measured.latencyMs,
    health: healthForLatency(measured.latencyMs),
    message: 'ok',
    source: 'core',
  };
}

/**
 * Probe one node without mutating anything.
 *
 * `health: null` means "this could not be measured" (core stopped, or a protocol the current
 * engine cannot dial) - the caller records nothing in that case instead of inventing a fault.
 */
export async function probeNode(
  nodeId: string,
  options: { timeoutMs?: number; probeUrl?: string } = {},
): Promise<NodeProbeResult> {
  const timeoutMs = options.timeoutMs ?? getAirportProbeTimeoutMs();
  const probeUrl = options.probeUrl ?? getAirportProbeUrl();
  const row = requireNodeRow(nodeId);
  const node = toEgressNode(row);
  if (!node) {
    return { ok: false, latencyMs: 0, health: null, message: 'unsupported node protocol', source: 'manual' };
  }
  const engine = engineForProtocol(node.protocol);
  if (engine === 'unsupported') {
    return {
      ok: false,
      latencyMs: 0,
      health: null,
      message: `${node.protocol} needs the egress core`,
      source: 'manual',
    };
  }
  if (engine === 'core') return probeViaCore(node, timeoutMs, probeUrl);
  return probeViaBuiltin(node, probeEndpoint(probeUrl), timeoutMs);
}

/**
 * Probe one node and book the result.
 *
 * @param options `probeUrl` exists for the tests and for the airport-wide test, which reuses
 *   one URL for every node instead of re-reading the environment per node.
 * @throws never - a failed probe is a recorded fact, not an exception the API should turn
 *   into a 500.
 */
export async function testNode(
  nodeId: string,
  options: { timeoutMs?: number; probeUrl?: string } = {},
): Promise<NodeProbeResult> {
  const result = await probeNode(nodeId, options);
  recordProbeResult(nodeId, result, 'manual');
  return result;
}

/** Nodes one airport test may probe in a single call (a console action, not a patrol). */
export const AIRPORT_TEST_MAX = 200;

export interface AirportProbeSummaryRow {
  nodeId: string;
  name: string;
  ok: boolean;
  latencyMs: number;
  health: string;
  message: string;
  checkedAt: string;
}

export interface AirportProbeSummary {
  tested: number;
  ok: number;
  failed: number;
  skipped: number;
  truncated: boolean;
  pending: number;
  durationMs: number;
  results: AirportProbeSummaryRow[];
}

export interface AirportProbeOptions {
  limit?: number;
  onlyEnabled?: boolean;
  onlyUnhealthy?: boolean;
  budgetMs?: number;
}

/**
 * Test up to `limit` nodes of one airport, giving up at `budgetMs`.
 *
 * The budget is not a nicety: an HTTP handler that probes 48 unreachable nodes at 8 s each
 * would hold the request for six minutes. When it runs out the caller is told exactly how
 * many are left (`pending`) and can call again.
 */
export async function testAirportNodes(
  airportId: string,
  options: AirportProbeOptions = {},
  now: number = Date.now(),
): Promise<AirportProbeSummary> {
  const startedAt = Date.now();
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 24)), AIRPORT_TEST_MAX);
  const budgetMs = Math.min(Math.max(1_000, Math.trunc(options.budgetMs ?? 20_000)), 30_000);
  const rows = requireProbeRows(airportId, limit, options);
  const results: AirportProbeSummaryRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    if (Date.now() - startedAt >= budgetMs) break;
    const result = await testNode(row.id);
    if (result.health === null) skipped += 1;
    results.push({
      nodeId: row.id,
      name: row.name,
      ok: result.ok,
      latencyMs: result.latencyMs,
      health: result.health ?? row.health,
      message: result.message,
      checkedAt: new Date(Date.now()).toISOString(),
    });
  }
  const tested = results.length;
  const remaining = rows.length - tested;
  return {
    tested,
    ok: results.filter((row) => row.ok).length,
    failed: results.filter((row) => !row.ok && row.health !== 'unsupported').length,
    skipped,
    truncated: remaining > 0,
    pending: remaining,
    durationMs: Date.now() - startedAt,
    results,
  };
}

function requireProbeRows(
  airportId: string,
  limit: number,
  options: AirportProbeOptions,
): Array<{ id: string; name: string; health: string }> {
  const conditions = ['n.airport_id = ?', "n.health <> 'unsupported'"];
  const params: (string | number)[] = [airportId];
  if (options.onlyEnabled !== false) conditions.push('n.enabled = 1');
  if (options.onlyUnhealthy) conditions.push("n.health IN ('degraded', 'failing')");
  return queryAll<{ id: string; name: string; health: string }>(
    `SELECT n.id, n.name, n.health FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE ${conditions.join(' AND ')} AND a.enabled = 1
      ORDER BY (CASE WHEN n.health = 'failing' THEN 0 ELSE 1 END), n.position ASC, n.id ASC
      LIMIT ?`,
    [...params, limit],
  );
}
