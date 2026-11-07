import {
  getEgressCoreLanes,
  getEgressCoreMode,
  getAirportProbeTimeoutMs,
  getAirportProbeUrl,
} from '@/lib/env';

import type { EgressStatusPayload } from '@/lib/types';
import {
  coreApiTarget,
  readCoreStatus,
  reloadCoreConfig,
  restartCore,
  startCore,
} from '@/lib/egress/core/process';
import { clearStaleSyncRuns } from './subscribe/sync';
import { BUILTIN_PROTOCOLS, type EgressEngine } from './types';
import { countNodesByEngine } from './nodes/repository';
import { engineForProtocol } from './nodes/validation';
import { markNodesUnsupported } from './nodes/state';

/**
 * Engine selection: who can dial what, right now.
 *
 * The honest-degradation rule lives here. A `vless` node on a gateway without the core is
 * `unsupported`, never `failing`: the node is fine, the engine is missing, and pretending
 * otherwise would fill the console with red badges the operator cannot fix from this screen.
 */

/** The engine that will actually carry traffic: the core when it is configured and up. */
export function currentEngine(): EgressEngine {
  if (getEgressCoreMode() !== 'mihomo') return 'builtin';
  return readCoreStatus().running ? 'core' : 'builtin';
}

/** True when the configured engine can dial this protocol at all. */
export function canDialProtocol(protocol: string): boolean {
  return engineForProtocol(protocol) !== 'unsupported';
}

/**
 * Warm the core up at boot and reconcile the node table with what is available.
 *
 * Called from `instrumentation.ts`; a failure is logged, never thrown, because a missing
 * mihomo binary must not take the gateway down.
 */
export async function bootstrapEgressCore(): Promise<void> {
  // C-3: the boot hook of the repair. `runEgressPatrolTick()` also calls it, but that tick is
  // skipped whenever `AIRPORT_PATROL=off`, and this runs unconditionally on every start.
  clearStaleSyncRuns();
  if (getEgressCoreMode() !== 'mihomo') {
    // No core: every core-only node is `unsupported` so it is excluded from rotation.
    markNodesUnsupported('builtin');
    return;
  }
  try {
    const status = await startCore();
    if (!status.running) console.warn('[egress] core did not start:', status.lastError ?? 'unknown');
  } catch (error) {
    console.warn('[egress] core start failed:', error instanceof Error ? error.message : error);
  }
}

/** Reload the core configuration after the node table changed; never throws. */
export async function reloadEgressCoreSafely(): Promise<boolean> {
  if (getEgressCoreMode() !== 'mihomo') return false;
  try {
    return await reloadCoreConfig();
  } catch {
    return false;
  }
}

/** The console's engine card. */
export function egressStatus(): EgressStatusPayload {
  const core = readCoreStatus();
  const counts = countNodesByEngine();
  return {
    engine: currentEngine(),
    core: {
      enabled: core.enabled,
      running: core.running,
      version: core.version,
      binPath: core.binPath,
      pid: core.pid,
      startedAt: core.startedAt === null ? null : new Date(core.startedAt).toISOString(),
      restarts: core.restarts,
      lastError: core.lastError,
      lanes: core.lanes.map((lane) => ({
        index: lane.index,
        port: lane.port,
        group: lane.group,
        nodeId: lane.nodeId,
      })),
    },
    builtin: { protocols: [...BUILTIN_PROTOCOLS] },
    probe: { url: getAirportProbeUrl(), timeoutMs: getAirportProbeTimeoutMs() },
    nodes: counts,
  };
}

/** Restart the core (idempotent) and report the new state. */
export async function restartEgressCore(reason = 'requested from the console'): Promise<EgressStatusPayload> {
  if (getEgressCoreMode() !== 'mihomo') {
    throw new Error('egress core is not enabled');
  }
  await restartCore(reason);
  return egressStatus();
}

/** How many lanes the core offers; the concurrency ceiling of distinct nodes at once. */
export function coreLaneCount(): number {
  return getEgressCoreLanes();
}

/** Exposed for the console card and the probe: is the Clash API reachable? */
export function coreApiReachable(): boolean {
  return readCoreStatus().running && coreApiTarget() !== null;
}
