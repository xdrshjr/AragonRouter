import { execute, queryOne } from '@/lib/db';
import { getAirportSlowMs } from '@/lib/env';
import {
  isNodeAttempt,
  type EgressAttempt,
  type NodeHealth,
  type NodeProbeResult,
} from '@/lib/egress/types';
import { engineForProtocol } from './validation';

/**
 * Health bookkeeping for nodes.
 *
 * The invariant this file exists for: **a node failure never makes a key look bad, and a
 * key failure never makes a node look bad.** Only `recordEgressFailure` (a tunnel that could
 * not be built) moves counters here; an upstream 401 belongs to `provider_credentials`.
 */

export const NODE_COOLDOWN_FIRST_MS = 60_000;
export const NODE_COOLDOWN_SECOND_MS = 5 * 60_000;
export const NODE_COOLDOWN_REPEAT_MS = 15 * 60_000;

/** The cooldown ladder: one minute, five minutes, then a quarter of an hour, capped. */
export function nodeCooldownForFailures(failures: number): number {
  if (failures <= 1) return NODE_COOLDOWN_FIRST_MS;
  if (failures === 2) return NODE_COOLDOWN_SECOND_MS;
  return NODE_COOLDOWN_REPEAT_MS;
}

/** A successful probe is `ok` or `degraded`; nothing else can come out of a success. */
export function healthForLatency(latencyMs: number, slowMs: number = getAirportSlowMs()): NodeHealth {
  return latencyMs >= slowMs ? 'degraded' : 'ok';
}

export type NodeProbeSource = 'builtin' | 'core' | 'manual' | 'traffic' | 'patrol';

export interface NodeSuccessInput {
  nodeId: string;
  latencyMs: number;
  source: NodeProbeSource;
  now?: number;
}

/** Book one success: clears the failure streak, the cooldown and the last error. */
export function recordNodeSuccess(input: NodeSuccessInput): void {
  const now = input.now ?? Date.now();
  const health = healthForLatency(input.latencyMs);
  execute(
    `UPDATE airport_nodes
        SET health = ?, consecutive_failures = 0, cooldown_until = NULL, last_error = NULL,
            last_latency_ms = ?, last_checked_at = ?, last_ok_at = ?,
            last_probe_source = ?, success_count = success_count + 1, updated_at = ?
      WHERE id = ?`,
    [health, Math.max(0, Math.trunc(input.latencyMs)), now, now, input.source, now, input.nodeId],
  );
}

export interface NodeFailureInput {
  nodeId: string;
  /** Already redacted; the text is shown in the console. */
  message: string;
  source: NodeProbeSource;
  latencyMs?: number;
  now?: number;
}

/** Book one failure: one more strike, `failing`, and the next cooldown step. */
export function recordNodeFailure(input: NodeFailureInput): void {
  const now = input.now ?? Date.now();
  const row = queryOne<{ consecutive_failures: number }>(
    'SELECT consecutive_failures FROM airport_nodes WHERE id = ?',
    [input.nodeId],
  );
  if (!row) return;
  const failures = Number(row.consecutive_failures) + 1;
  const cooldownMs = nodeCooldownForFailures(failures);
  execute(
    `UPDATE airport_nodes
        SET health = 'failing', consecutive_failures = ?, cooldown_until = ?, last_error = ?,
            last_checked_at = ?, last_probe_source = ?, failure_count = failure_count + 1,
            last_latency_ms = ?, updated_at = ?
      WHERE id = ?`,
    [
      failures,
      now + cooldownMs,
      input.message.slice(0, 300),
      now,
      input.source,
      input.latencyMs === undefined ? null : Math.max(0, Math.trunc(input.latencyMs)),
      now,
      input.nodeId,
    ],
  );
}

/** Book a whole probe result; a probe that could not tell leaves the counters alone. */
export function recordProbeResult(
  nodeId: string,
  result: NodeProbeResult,
  source: NodeProbeSource = 'manual',
  now: number = Date.now(),
): void {
  if (result.health === null) return;
  if (result.ok) {
    recordNodeSuccess({ nodeId, latencyMs: result.latencyMs, source, now });
    return;
  }
  recordNodeFailure({ nodeId, message: result.message, source, latencyMs: result.latencyMs, now });
}

/**
 * Traffic-path bookkeeping for one attempt.
 *
 * A `direct` attempt has no node to blame, so both helpers return immediately: the whole
 * point of `EgressAttempt` being a union is that this check cannot be forgotten.
 */
export function recordEgressSuccess(attempt: EgressAttempt, latencyMs = 0, now = Date.now()): void {
  if (!isNodeAttempt(attempt)) return;
  recordNodeSuccess({ nodeId: attempt.node.id, latencyMs, source: 'traffic', now });
}

export function recordEgressFailure(
  attempt: EgressAttempt,
  error: unknown,
  now = Date.now(),
): void {
  if (!isNodeAttempt(attempt)) return;
  recordNodeFailure({
    nodeId: attempt.node.id,
    message: describeNodeFailure(error),
    source: 'traffic',
    now,
  });
}

/** One line for `last_error`; never a URL, never a credential. */
export function describeNodeFailure(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return String(error).slice(0, 300);
}

/** Forget the health of one node (`POST .../reset`): back to `unknown`, counters zeroed. */
export function resetNodeHealth(nodeId: string, now: number = Date.now()): void {
  execute(
    `UPDATE airport_nodes
        SET health = 'unknown', consecutive_failures = 0, cooldown_until = NULL,
            last_error = NULL, last_latency_ms = NULL, last_probe_source = NULL, updated_at = ?
      WHERE id = ?`,
    [now, nodeId],
  );
}

/** Protocols one engine can dial; `core` covers everything the built-in dialer does not. */
export function protocolsForEngine(engine: 'builtin' | 'core'): string[] {
  return engine === 'builtin' ? ['socks5', 'http'] : ['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic'];
}

/**
 * Mark every node the *current* engine cannot dial as `unsupported`.
 *
 * Used when the core stops: the nodes are not broken, the engine is not running, and saying
 * `failing` would leave them with a failure streak and a cooldown once the core is back.
 */
export function markNodesUnsupported(engine: 'builtin' | 'core', now: number = Date.now()): number {
  const supported = protocolsForEngine(engine);
  const known = [...protocolsForEngine('builtin'), ...protocolsForEngine('core')];
  const knownMarks = known.map(() => '?').join(', ');
  const supportedMarks = supported.map(() => '?').join(', ');
  const result = execute(
    `UPDATE airport_nodes SET health = 'unsupported', updated_at = ?
      WHERE health <> 'unsupported'
        AND protocol IN (${knownMarks})
        AND protocol NOT IN (${supportedMarks})`,
    [now, ...known, ...supported],
  );
  return result.changes;
}

/**
 * Reset `unsupported` back to `unknown` for the protocols the engine now supports.
 *
 * `consecutive_failures` and `cooldown_until` are deliberately untouched: this is "we could
 * not try before", not "we tried and it worked", so a streak earned earlier survives.
 */
export function resetUnsupportedNodes(engine: 'builtin' | 'core', now: number = Date.now()): number {
  const protocols = protocolsForEngine(engine);
  if (protocols.length === 0) return 0;
  const marks = protocols.map(() => '?').join(', ');
  const result = execute(
    `UPDATE airport_nodes SET health = 'unknown', updated_at = ?
      WHERE health = 'unsupported' AND protocol IN (${marks})`,
    [now, ...protocols],
  );
  return result.changes;
}

/** True when the node's protocol is dialable by the configured engine right now. */
export function isDialableProtocol(protocol: string): boolean {
  return engineForProtocol(protocol) !== 'unsupported';
}
