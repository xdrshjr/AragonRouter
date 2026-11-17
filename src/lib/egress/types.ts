/**
 * Domain types of the Airport Egress Pool (C-EGRESS).
 *
 * The feature answers "which network position does this upstream call leave from": an
 * airport subscription becomes a tree of airports and nodes, each node is dialable through
 * one of two engines, and the relay picks a *healthy* node per upstream call. Nothing here
 * is a wire DTO - the console shapes live in `src/lib/types.ts` and never carry a
 * credential.
 */

/** Who actually builds the tunnel: the built-in dialer, or the optional mihomo core. */
export type EgressEngine = 'builtin' | 'core';

/**
 * Health of one node.
 *
 * `unsupported` is *not* a fault: it means the engine currently running cannot dial the
 * node's protocol (e.g. `vless` without the core). It is excluded from rotation instead of
 * being retried, so it never turns into a pile of failures.
 */
export type NodeHealth = 'unknown' | 'ok' | 'degraded' | 'failing' | 'unsupported';

/** Every health value, in the order the console offers them. */
export const NODE_HEALTHS: readonly NodeHealth[] = [
  'unknown',
  'ok',
  'degraded',
  'failing',
  'unsupported',
] as const;

export function isNodeHealth(value: unknown): value is NodeHealth {
  return typeof value === 'string' && (NODE_HEALTHS as readonly string[]).includes(value);
}

/** How one airport spreads its nodes over successive upstream calls. */
export type NodeStrategy = 'failover' | 'round-robin' | 'random';

export const NODE_STRATEGIES: readonly NodeStrategy[] = ['failover', 'round-robin', 'random'] as const;

export function isNodeStrategy(value: unknown): value is NodeStrategy {
  return typeof value === 'string' && (NODE_STRATEGIES as readonly string[]).includes(value);
}

/** Protocols a subscription can carry; `socks5`/`http` are dialable by the built-in engine. */
export type AirportProtocol =
  | 'vless'
  | 'vmess'
  | 'trojan'
  | 'ss'
  | 'hysteria2'
  | 'tuic'
  | 'socks5'
  | 'http';

export const AIRPORT_PROTOCOLS: readonly AirportProtocol[] = [
  'vless',
  'vmess',
  'trojan',
  'ss',
  'hysteria2',
  'tuic',
  'socks5',
  'http',
] as const;

export function isAirportProtocol(value: unknown): value is AirportProtocol {
  return typeof value === 'string' && (AIRPORT_PROTOCOLS as readonly string[]).includes(value);
}

/** Protocols the built-in (zero dependency) dialer can tunnel. Everything else needs core. */
export const BUILTIN_PROTOCOLS: readonly AirportProtocol[] = ['socks5', 'http'] as const;

/** The two planes that own an egress binding: the text gateway and the media capabilities. */
export type EgressOwnerKind = 'llm' | 'capability';

/**
 * Who a binding belongs to. A bare string is an LLM provider id (the historical form, so
 * every existing call site keeps compiling and behaving byte for byte); the object form
 * names another plane. The kind only selects one of two fixed table pairs in `binding.ts`.
 */
export type EgressOwner = string | { kind: EgressOwnerKind; id: string };

/** `provider_egress.mode`: straight from the server IP, or through an airport pool. */
export type EgressMode = 'direct' | 'airport';

export const EGRESS_MODES: readonly EgressMode[] = ['direct', 'airport'] as const;

export function isEgressMode(value: unknown): value is EgressMode {
  return value === 'direct' || value === 'airport';
}

/**
 * One dialable node as the relay and the engines see it.
 *
 * Deliberately free of `credential_enc` and of the plaintext credential: a caller that
 * needs to dial asks `openNodeCredential(nodeId)` for the one secret, so a node object can
 * be logged, stored in a plan and passed around without ever carrying a password.
 */
export interface EgressNode {
  id: string;
  airportId: string;
  /** Snapshot of the airport name, for logs and messages. */
  airportName: string;
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  transport: string | null;
  security: string | null;
  sni: string | null;
  /** Name inside the mihomo configuration; `null` for nodes core never sees. */
  coreName: string | null;
  /**
   * Engine that can dial this node right now; `unsupported` when the configured engine
   * cannot (the node is then excluded from every plan).
   */
  engine: EgressEngine | 'unsupported';
  enabled: boolean;
  position: number;
  health: NodeHealth;
  cooldownUntil: number | null;
  consecutiveFailures: number;
  lastLatencyMs: number | null;
}

/** One step of an egress plan: leave directly, or through a node. */
export interface DirectAttempt {
  kind: 'direct';
}

export interface NodeAttempt {
  kind: 'node';
  node: EgressNode;
  /** Engine that will dial it; never `'unsupported'` (such nodes never enter a plan). */
  engine: EgressEngine;
}

export type EgressAttempt = DirectAttempt | NodeAttempt;

/** The one direct attempt; shared because it is immutable. */
export const DIRECT_ATTEMPT: DirectAttempt = Object.freeze({ kind: 'direct' });

export function isNodeAttempt(attempt: EgressAttempt): attempt is NodeAttempt {
  return attempt.kind === 'node';
}

/**
 * A tunnel could not be established: DNS, refused connection, a SOCKS5 reply other than 0,
 * a TLS handshake failure or a lane that is not available.
 *
 * The distinction from "the upstream answered 4xx/5xx" is the whole point: this error
 * blames the *node*, and the relay reacts by trying the next node with the same key. The
 * key's counters must not move.
 */
export class EgressError extends Error {
  /**
   * True when the request had already been handed to the socket before this failure, so the
   * upstream may have received (and started to bill) it. A caller that must not repeat a paid
   * call reads this; everyone else may ignore it, which is why the default is `false`.
   */
  readonly requestSent: boolean;

  constructor(message: string, options: { requestSent?: boolean } = {}) {
    super(message);
    this.name = 'EgressError';
    this.requestSent = options.requestSent ?? false;
  }
}

/**
 * The egress *engine* could not build a tunnel - no core process, no free lane, the engine
 * switched off - as opposed to a node that refused the connection.
 *
 * The distinction is the third failure class of the design: an engine that is down says
 * nothing about the nodes, so the relay must not move their health towards `failing`. Booking
 * those would let one busy moment (the lane queue limit) flag every healthy node and collapse
 * the pool the next request needs.
 *
 * It still extends {@link EgressError}, so the credential pool keeps treating it as "not the
 * key's fault" without knowing about this subclass.
 */
export class EgressEngineError extends EgressError {
  constructor(message: string) {
    super(message);
    this.name = 'EgressEngineError';
  }
}

/** Why a candidate was left out of a plan; counted, never dropped silently. */
export type EgressExclusionReason =
  | 'node_disabled'
  | 'airport_disabled'
  | 'protocol_unsupported'
  | 'core_unavailable'
  | 'no_nodes'
  | 'pinned_node_missing'
  | 'direct_fallback';

/** The ordered node list one client request uses, plus whether direct is a last resort. */
export interface EgressPlan {
  mode: EgressMode;
  /**
   * The attempt for the `callIndex`-th upstream call of this request.
   *
   * Indexes wrap, so eight credential attempts always find a node even when the pool is
   * smaller. `mode: 'direct'` answers `{kind:'direct'}` for every index, which is exactly
   * the behaviour this gateway had before the feature existed.
   *
   * @throws EgressError when the pool is empty and direct fallback is off.
   */
  attemptAt(callIndex: number): EgressAttempt;
  /** Whether an empty pool may fall back to the server IP (`allow_direct_fallback`). */
  allowDirectFallback: boolean;
  /** Diagnostics: how many nodes entered the plan, and why others did not. */
  summary: { nodes: number; excluded: Record<string, number> };
}

/** One row of the console's "preview egress" table; zero side effects. */
export interface EgressPlanPreviewNode {
  nodeId: string;
  name: string;
  airport: string;
  health: NodeHealth;
  latencyMs: number | null;
  engine: EgressEngine;
}

export interface EgressPlanPreview {
  providerId: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  ordered: EgressPlanPreviewNode[];
  excluded: Record<string, number>;
  allowDirectFallback: boolean;
  pinnedNodeId: string | null;
  /** The pinned node is gone, disabled or unsupported: the pool is used instead. */
  pinnedMissing: boolean;
}

/** Outcome of one probe (manual test or patrol round). */
export interface NodeProbeResult {
  ok: boolean;
  latencyMs: number;
  /** `null` when the probe could not tell (e.g. the core answered "not started"). */
  health: NodeHealth | null;
  message: string;
  source: 'builtin' | 'core' | 'manual';
}
