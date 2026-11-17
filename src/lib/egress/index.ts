/**
 * Barrel of the Airport Egress Pool (C-EGRESS).
 *
 * Re-exports only: no logic, no side effects, and no import of `proxy.ts` /
 * `route-relay.ts` (the relay depends on this module, never the other way round). The two
 * entry points the rest of the gateway uses are {@link upstreamFetch} and
 * {@link resolveEgressPlan}.
 */

export type {
  AirportProtocol,
  DirectAttempt,
  EgressAttempt,
  EgressEngine,
  EgressError as EgressErrorType,
  EgressExclusionReason,
  EgressMode,
  EgressNode,
  EgressOwner,
  EgressOwnerKind,
  EgressPlan,
  EgressPlanPreview,
  EgressPlanPreviewNode,
  NodeAttempt,
  NodeHealth,
  NodeProbeResult,
  NodeStrategy,
} from './types';
export {
  AIRPORT_PROTOCOLS,
  BUILTIN_PROTOCOLS,
  DIRECT_ATTEMPT,
  EGRESS_MODES,
  EgressError,
  NODE_HEALTHS,
  NODE_STRATEGIES,
  isAirportProtocol,
  isEgressMode,
  isNodeAttempt,
  isNodeHealth,
  isNodeStrategy,
} from './types';

export { upstreamFetch } from './dispatch';
export type { UpstreamFetchOptions } from './dispatch';

export {
  getProviderEgressPublic,
  listAirportBoundProviders,
  previewEgressPlan,
  putProviderEgress,
  readProviderEgress,
  resolveEgressPlan,
} from './binding';
export type { ProviderEgressInput, ProviderEgressRow } from './binding';

export {
  bootstrapEgressCore,
  canDialProtocol,
  coreApiReachable,
  coreLaneCount,
  currentEngine,
  egressStatus,
  reloadEgressCoreSafely,
  restartEgressCore,
} from './engine';

export { runAirportProbeNow, runEgressPatrolTick } from './patrol';
export type { EgressPatrolOptions, EgressPatrolSummary } from './patrol';
