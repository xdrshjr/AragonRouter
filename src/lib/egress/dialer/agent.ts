import type * as Http from 'node:http';
import type * as Https from 'node:https';
import type * as Net from 'node:net';
import type * as Tls from 'node:tls';
import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { sha256Hex } from '@/lib/crypto';
import { EgressError, type EgressNode } from '@/lib/egress/types';
import { openHttpConnectTunnel } from './http-connect';
import { openSocks5Tunnel } from './socks5';

/**
 * Per-node HTTP(S) agents: the piece that makes an upstream call leave through a proxy.
 *
 * `https.request` cannot be handed a ready socket, but an `Agent.createConnection` may
 * return *any* connected socket - so the agent builds the tunnel and lets Node speak HTTP
 * on top of it. Two rules matter and are easy to get wrong:
 *
 *  1. `servername` is the **upstream** host, never the proxy host, or every certificate
 *     check fails.
 *  2. **Reuse is engine-dependent.** The built-in dialer reuses connections per node (a
 *     pooled socket always ends at the same node, so reuse is safe). The core engine must
 *     not: a lane's `select` only affects connections created *after* the switch, so a
 *     reused socket silently keeps the previous node. That is the failure mode where the
 *     console shows a healthy rotation while every call leaves from one node.
 */

/** Pooled agents are bounded independently of the node count. */
export const AGENT_CACHE_MAX = 32;
export const DIAL_TIMEOUT_MS = 15_000;

type AnyAgent = Http.Agent | Https.Agent;

interface CreateConnectionOptions {
  host?: string;
  port?: number;
  servername?: string;
  [key: string]: unknown;
}

type CreateConnectionCallback = (error: Error | null, socket?: Net.Socket) => void;

/** A proxy a tunnel can be built through. */
export interface DialProxy {
  protocol: 'socks5' | 'http';
  host: string;
  port: number;
  credential?: string | null;
}

interface DialTarget {
  host: string;
  port: number;
  servername?: string;
}

const nodeAgents = new Map<string, AnyAgent>();
const laneAgents = new Map<string, AnyAgent>();
const retired = new Set<AnyAgent>();

/** `user:pass` (the form the console and subscriptions use) -> SOCKS5 credentials. */
export function splitProxyCredential(
  credential: string | null | undefined,
): { username: string; password: string } | undefined {
  if (!credential) return undefined;
  const separator = credential.indexOf(':');
  if (separator < 0) return { username: credential, password: '' };
  return { username: credential.slice(0, separator), password: credential.slice(separator + 1) };
}

/** The proxy a node dials through; `http` nodes speak CONNECT, everything else SOCKS5. */
export function proxyForNode(node: EgressNode, credential: string | null): DialProxy {
  if (node.protocol === 'socks5') {
    return { protocol: 'socks5', host: node.server, port: node.port, credential };
  }
  if (node.protocol === 'http') {
    return { protocol: 'http', host: node.server, port: node.port, credential };
  }
  // Core-backed protocols never reach the built-in dialer; the engine check upstream keeps
  // this branch unreachable, and failing loudly beats dialing the wrong kind of proxy.
  throw new EgressError(`the built-in dialer cannot dial a ${node.protocol} node`);
}

/** Open the tunnel itself (no TLS yet). */
export async function openTunnel(
  proxy: DialProxy,
  target: DialTarget,
  options: { timeoutMs: number; signal?: AbortSignal | null },
): Promise<Net.Socket> {
  const place = { host: proxy.host, port: proxy.port };
  const remote = { host: target.host, port: target.port };
  if (proxy.protocol === 'socks5') {
    return openSocks5Tunnel({
      proxy: place,
      target: remote,
      credentials: splitProxyCredential(proxy.credential),
      timeoutMs: options.timeoutMs,
      signal: options.signal ?? undefined,
    });
  }
  return openHttpConnectTunnel({
    proxy: place,
    target: remote,
    credentials: splitProxyCredential(proxy.credential),
    timeoutMs: options.timeoutMs,
    signal: options.signal ?? undefined,
  });
}

/** Wrap an established tunnel in TLS for the upstream host. */
export function startTls(
  socket: Net.Socket,
  target: DialTarget,
  timeoutMs: number,
): Promise<Tls.TLSSocket> {
  const tls = nodeBuiltin<typeof Tls>('node:tls');
  return new Promise<Tls.TLSSocket>((resolve, reject) => {
    const secure = tls.connect({
      socket,
      servername: target.servername ?? target.host,
      ALPNProtocols: ['http/1.1'],
    });
    const timer = setTimeout(() => {
      secure.destroy();
      reject(new EgressError('TLS handshake timed out'));
    }, timeoutMs);
    secure.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(secure);
    });
    secure.once('error', (error: Error) => {
      clearTimeout(timer);
      reject(new EgressError(`TLS handshake failed: ${error.message}`));
    });
  });
}

/** Dial `target` through `proxy`, optionally upgrading to TLS. */
export async function dialThroughProxy(
  proxy: DialProxy,
  target: DialTarget,
  options: { timeoutMs?: number; signal?: AbortSignal | null; secure: boolean },
): Promise<Net.Socket> {
  const timeoutMs = options.timeoutMs ?? DIAL_TIMEOUT_MS;
  const tunnel = await openTunnel(proxy, target, {
    timeoutMs,
    signal: options.signal ?? null,
  });
  if (!options.secure) return tunnel;
  return startTls(tunnel, target, timeoutMs);
}

function createConnection(
  dial: (options: CreateConnectionOptions, callback: CreateConnectionCallback) => void,
): (options: CreateConnectionOptions, callback: CreateConnectionCallback) => void {
  return (options, callback) => {
    try {
      dial(options, callback);
    } catch (error) {
      callback(error instanceof Error ? error : new EgressError(String(error)));
    }
  };
}

function targetOf(options: CreateConnectionOptions): DialTarget {
  const host = typeof options.host === 'string' ? options.host : '';
  const port = typeof options.port === 'number' ? options.port : 0;
  if (!host || !port) throw new EgressError('agent asked for a connection without a target');
  return { host, port, servername: host };
}

/** Move an entry to the young end of the LRU. */
function touch<T>(cache: Map<string, T>, key: string, value: T): void {
  cache.delete(key);
  cache.set(key, value);
}

/**
 * Retire an agent instead of destroying it.
 *
 * `agent.destroy()` also closes the sockets currently carrying responses, so
 * "someone edited a node note" would abort every streaming SSE answer in flight. A retired
 * agent stops accepting new sockets and is destroyed once its last socket is free.
 */
function retire(agent: AnyAgent): void {
  retired.add(agent);
  const destroyWhenIdle = (): void => {
    if (!retired.has(agent)) return;
    const inUse = Object.keys(
      (agent as unknown as { sockets?: Record<string, unknown> }).sockets ?? {},
    ).length;
    if (inUse > 0) return;
    retired.delete(agent);
    agent.destroy();
  };
  agent.on('free', destroyWhenIdle);
  destroyWhenIdle();
}

interface BuildAgentInput {
  keepAlive: boolean;
  /** The agent's own protocol must match the request's, or Node refuses to use it. */
  secure: boolean;
  dial: (options: CreateConnectionOptions, callback: CreateConnectionCallback) => void;
}

function buildAgent(input: BuildAgentInput): AnyAgent {
  const options = {
    keepAlive: input.keepAlive,
    // A non-reusing agent gets an unbounded pool on purpose: `keepAlive: false` already gives
    // one socket per request, so a `maxSockets` cap would only queue a concurrent request
    // behind a streaming one - and a queued request has no timeout, because `setTimeout` only
    // starts once a socket is assigned.
    maxSockets: input.keepAlive ? 8 : Infinity,
    keepAliveMsecs: input.keepAlive ? 10_000 : 0,
  };
  // `http.request` rejects an agent whose protocol is `https:` ("Protocol "http:" not
  // supported. Expected "https:""), so a plain-`http:` upstream - a local gateway, an
  // internal relay - needs an `http.Agent` even though the tunnel itself is the same. The
  // dialed connection is a plain socket in both cases; only the record layer differs, and
  // that is applied by `startTls()` below.
  const agent: AnyAgent = input.secure
    ? new (nodeBuiltin<typeof Https>('node:https').Agent)(options)
    : new (nodeBuiltin<typeof Http>('node:http').Agent)(options);
  (agent as unknown as { createConnection: unknown }).createConnection = createConnection(input.dial);
  return agent;
}

/**
 * The agent that dials `node`.
 *
 * @param credential plaintext node credential, only ever held for the socket's lifetime.
 * @param secure false for a plain `http:` upstream (no TLS upgrade).
 */
export function getNodeAgent(
  node: EgressNode,
  credential: string | null,
  secure: boolean,
): AnyAgent {
  // The credential is part of the key: a subscription sync can rewrite a node's password
  // without touching its id, and a cached agent built from the old secret would keep
  // authenticating with it. Only a hash is kept, never the secret itself.
  const revision = credential === null ? 'none' : sha256Hex(credential).slice(0, 12);
  const key = `${node.id}|${revision}|${secure ? 'https' : 'http'}`;
  const cached = nodeAgents.get(key);
  if (cached) {
    touch(nodeAgents, key, cached);
    return cached;
  }
  const proxy = proxyForNode(node, credential);
  const agent = buildAgent({
    // A plain-http tunnel cannot be reused safely across nodes either, but the node key
    // already pins the socket to one node, so keep-alive stays correct.
    keepAlive: true,
    secure,
    dial: (options, callback) => {
      dialThroughProxy(proxy, targetOf(options), {
        secure,
        timeoutMs: DIAL_TIMEOUT_MS,
      }).then(
        (socket) => callback(null, socket),
        (error: unknown) =>
          callback(error instanceof Error ? error : new EgressError(String(error))),
      );
    },
  });
  touch(nodeAgents, key, agent);
  evictOldest();
  return agent;
}

function evictOldest(): void {
  while (nodeAgents.size > AGENT_CACHE_MAX) {
    const oldest = nodeAgents.keys().next();
    if (oldest.done) return;
    const agent = nodeAgents.get(oldest.value);
    nodeAgents.delete(oldest.value);
    if (agent) retire(agent);
  }
}

/**
 * The agent that dials one core lane.
 *
 * `keepAlive: false` is a correctness requirement, not a tuning knob: a lane's selected
 * node applies to connections created after the switch, so a pooled socket would keep
 * leaving through the previous node and the rotation would silently do nothing.
 */
export function getLaneAgent(lanePort: number, generation: number, secure: boolean): AnyAgent {
  const key = `${lanePort}|${generation}|${secure ? 'https' : 'http'}`;
  const cached = laneAgents.get(key);
  if (cached) return cached;
  const proxy: DialProxy = { protocol: 'socks5', host: '127.0.0.1', port: lanePort };
  const agent = buildAgent({
    keepAlive: false,
    secure,
    dial: (options, callback) => {
      dialThroughProxy(proxy, targetOf(options), {
        secure,
        timeoutMs: DIAL_TIMEOUT_MS,
      }).then(
        (socket) => callback(null, socket),
        (error: unknown) =>
          callback(error instanceof Error ? error : new EgressError(String(error))),
      );
    },
  });
  laneAgents.set(key, agent);
  return agent;
}

/** Drop every agent of one node; sockets already in flight keep running. */
export function invalidateNodeAgent(nodeId: string): void {
  for (const [key, agent] of nodeAgents) {
    if (!key.startsWith(`${nodeId}|`)) continue;
    nodeAgents.delete(key);
    retire(agent);
  }
}

/** Drop the connections of one lane (called when the lane is re-pointed at a node). */
export function invalidateLane(lanePort: number): void {
  for (const [key, agent] of laneAgents) {
    if (!key.startsWith(`${lanePort}|`)) continue;
    laneAgents.delete(key);
    retire(agent);
  }
}

/**
 * Destroy every cached agent.
 *
 * Only for moments where no request can be in flight (engine restart, whole table cleared):
 * unlike {@link invalidateNodeAgent} this closes live sockets.
 */
export function resetNodeAgents(): void {
  for (const agent of nodeAgents.values()) agent.destroy();
  for (const agent of laneAgents.values()) agent.destroy();
  nodeAgents.clear();
  laneAgents.clear();
  retired.clear();
}

/** Diagnostics for the engine status card and the tests. */
export function agentCacheSize(): { nodes: number; lanes: number; retired: number } {
  return { nodes: nodeAgents.size, lanes: laneAgents.size, retired: retired.size };
}
