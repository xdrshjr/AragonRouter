/**
 * Public surface of the AI media capability plane.
 *
 * Only re-exports: it carries no logic, so the module graph stays a DAG. Routes import the
 * gateway facade (`./gateway`) for the call paths and this barrel for everything else.
 */

export * from './types';
export * from './errors';
export {
  CAPABILITY_REGISTRY,
  getCapabilityDefinition,
  listCapabilityDefinitions,
  quotaUnitsFor,
} from './registry';
export { PROVIDER_PRESETS, authHeadersFor, getPreset, presetsFor } from './presets';
export { limitsFor } from './limits';
export {
  ensureCapabilityCatalog,
  getCapability,
  isCapabilityAllowedForTier,
  listCapabilities,
  listCapabilityGrants,
  setCapabilityDefaultLimit,
  setCapabilityEnabled,
  setCapabilityGrant,
} from './catalog';
export { computeAllReadiness, computeReadiness } from './readiness';
export { DENIAL_SPECS, authorizeCapabilityAccess, mediaDenial } from './access';
export {
  clearQuotaOverride,
  dayStartOf,
  getQuotaView,
  listQuotaOverrides,
  releaseQuota,
  reserveQuota,
  setQuotaOverride,
} from './quota';
export { classifyCapabilityOutcome, failureToHttp } from './classify';
export { ownsRecord } from './ownership';
export { logMediaRequest } from './logging';
export { runLiveTest } from './livetest';
export * from './view';
export type * from './view-types';
