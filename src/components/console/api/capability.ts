import type {
  AddCredentialsInput,
  AddCredentialsResult,
  BulkCredentialRequest,
  BulkCredentialResult,
  CapabilityActivityQuery,
  CapabilityAdminDto,
  CapabilityCredentialQuery,
  CapabilityEventQuery,
  CapabilityId,
  CreateCapabilityProviderPayload,
  CredentialDto,
  CredentialPage,
  CredentialTestResult,
  EventPage,
  LiveTestRequest,
  LiveTestResultDto,
  PresetDto,
  ProbeRequest,
  ProbeResultDto,
  ProviderDto,
  TierGrants,
  UpdateCapabilityPayload,
  UpdateCapabilityProviderPayload,
  UpdateCredentialPayload,
} from '@/components/console/capability-types';
import type { ProviderEgressInput, ProviderEgressPublic } from '@/components/console/types';
import { dataOf, listOf, normalizeProviderEgress } from './airports-shapes';
import {
  normalizeCapability,
  normalizeGrants,
  normalizePreset,
  normalizeProvider,
} from './capability-shapes';
import {
  normalizeAddResult,
  normalizeBulkResult,
  normalizeCredential,
  normalizeCredentialPage,
  normalizeCredentialTest,
  normalizeEvent,
  normalizeLiveResult,
  normalizeProbeResult,
} from './capability-pool-shapes';
import { enc, readPage, toQueryString } from './capability-query';
import { adminRequest } from './transport';

/**
 * The console's only HTTP client for the media plane's admin endpoints (spec 6.4). Every
 * answer is normalised (`capability-*-shapes.ts`) before a component sees it, so server drift
 * fails a contract test instead of blanking the page (lesson L-2).
 */

/** The six-row capability matrix with readiness, grants and today's counters. */
export async function listCapabilities(signal?: AbortSignal): Promise<CapabilityAdminDto[]> {
  const { rows } = listOf(await adminRequest('/capabilities', { signal }), 'capabilities');
  return rows.map(normalizeCapability);
}

/** Switch a capability on or off, or change its default daily limit. */
export async function updateCapability(
  id: CapabilityId,
  patch: UpdateCapabilityPayload,
  signal?: AbortSignal,
): Promise<CapabilityAdminDto> {
  const path = `/capabilities/${enc(id)}`;
  const payload = await adminRequest(path, { method: 'PATCH', body: patch, signal });
  return normalizeCapability(dataOf(payload, 'capability'));
}

/** Which tiers may use a capability. */
export async function getCapabilityGrants(
  id: CapabilityId,
  signal?: AbortSignal,
): Promise<TierGrants> {
  const payload = await adminRequest(`/capabilities/${enc(id)}/grants`, { signal });
  return normalizeGrants(dataOf(payload, 'grants'));
}

/** Allow or deny tiers; the tiers left out keep their verdict. */
export async function putCapabilityGrants(
  id: CapabilityId,
  grants: Partial<TierGrants>,
  signal?: AbortSignal,
): Promise<TierGrants> {
  const path = `/capabilities/${enc(id)}/grants`;
  const payload = await adminRequest(path, { method: 'PUT', body: grants, signal });
  return normalizeGrants(dataOf(payload, 'grants'));
}

/** The presets the "new upstream" form offers, with the fields each one declares. */
export async function listCapabilityPresets(signal?: AbortSignal): Promise<PresetDto[]> {
  const { rows } = listOf(await adminRequest('/capability-presets', { signal }), 'presets');
  return rows.map(normalizePreset);
}

/** Upstream instances, optionally of one capability. */
export async function listCapabilityProviders(
  capabilityId?: CapabilityId,
  signal?: AbortSignal,
): Promise<ProviderDto[]> {
  const path = `/capability-providers${toQueryString({ capabilityId })}`;
  return (await readPage(path, normalizeProvider, signal)).data;
}

/** One upstream with its counters (the drawer reads it when the list does not hold it yet). */
export async function getCapabilityProvider(
  id: string,
  signal?: AbortSignal,
): Promise<ProviderDto> {
  const payload = await adminRequest(`/capability-providers/${enc(id)}`, { signal });
  return normalizeProvider(dataOf(payload, 'upstream'));
}

/** Create an upstream (201). */
export async function createCapabilityProvider(
  input: CreateCapabilityProviderPayload,
  signal?: AbortSignal,
): Promise<ProviderDto> {
  const payload = await adminRequest('/capability-providers', {
    method: 'POST',
    body: input,
    signal,
  });
  return normalizeProvider(dataOf(payload, 'upstream'));
}

/** Edit an upstream; `position` re-orders it inside its capability's failover order. */
export async function updateCapabilityProvider(
  id: string,
  patch: UpdateCapabilityProviderPayload,
  signal?: AbortSignal,
): Promise<ProviderDto> {
  const path = `/capability-providers/${enc(id)}`;
  const payload = await adminRequest(path, { method: 'PATCH', body: patch, signal });
  return normalizeProvider(dataOf(payload, 'upstream'));
}

/** Delete an upstream, its credentials and its live jobs (204). */
export async function deleteCapabilityProvider(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/capability-providers/${enc(id)}`, { method: 'DELETE', signal });
}

/** The free key check of an upstream (it also refreshes the upstream's `lastTest`). */
export async function probeCapabilityProvider(
  id: string,
  input: ProbeRequest = {},
  signal?: AbortSignal,
): Promise<ProbeResultDto> {
  const body = { mode: 'probe', ...input };
  const path = `/capability-providers/${enc(id)}/test`;
  const payload = await adminRequest(path, { method: 'POST', body, signal });
  return normalizeProbeResult(dataOf(payload, 'probe result'));
}

/** The end-to-end sample of an upstream; a billed one needs `confirmBilled: true`. */
export async function liveTestCapabilityProvider(
  id: string,
  input: LiveTestRequest = {},
  signal?: AbortSignal,
): Promise<LiveTestResultDto> {
  const body = { mode: 'live', ...input };
  const path = `/capability-providers/${enc(id)}/test`;
  const payload = await adminRequest(path, { method: 'POST', body, signal });
  return normalizeLiveResult(dataOf(payload, 'live test'));
}

/** How an upstream leaves the building; the same shape as the text providers' binding. */
export async function getCapabilityProviderEgress(
  id: string,
  signal?: AbortSignal,
): Promise<ProviderEgressPublic> {
  const payload = await adminRequest(`/capability-providers/${enc(id)}/egress`, { signal });
  return readEgress(id, dataOf(payload, 'egress binding'));
}

/** Bind an upstream to `direct` or to a pool of airports. */
export async function putCapabilityProviderEgress(
  id: string,
  input: ProviderEgressInput,
  signal?: AbortSignal,
): Promise<ProviderEgressPublic> {
  const path = `/capability-providers/${enc(id)}/egress`;
  const payload = await adminRequest(path, { method: 'PUT', body: input, signal });
  return readEgress(id, dataOf(payload, 'egress binding'));
}

/** The binding reader needs the upstream id; a handler that leaves it out still reads. */
function readEgress(id: string, raw: unknown): ProviderEgressPublic {
  const record = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return normalizeProviderEgress({ providerId: id, ...record });
}

/** One filtered, sorted page of an upstream's pool plus the counters of the whole pool. */
export async function listCapabilityCredentials(
  providerId: string,
  query: CapabilityCredentialQuery = {},
  signal?: AbortSignal,
): Promise<CredentialPage> {
  const path = `/capability-providers/${enc(providerId)}/credentials${toQueryString({ ...query })}`;
  return normalizeCredentialPage(await adminRequest(path, { signal }));
}

/** Add one key, or a pasted list (201); the answer counts what was taken. */
export async function addCapabilityCredentials(
  providerId: string,
  input: AddCredentialsInput,
  signal?: AbortSignal,
): Promise<AddCredentialsResult> {
  const path = `/capability-providers/${enc(providerId)}/credentials`;
  const payload = await adminRequest(path, { method: 'POST', body: input, signal });
  return normalizeAddResult(dataOf(payload, 'credential import'));
}

/** Edit a credential's label, note, switch, expiry or RPM limit. */
export async function updateCapabilityCredential(
  providerId: string,
  credentialId: string,
  patch: UpdateCredentialPayload,
  signal?: AbortSignal,
): Promise<CredentialDto> {
  const path = `/capability-providers/${enc(providerId)}/credentials/${enc(credentialId)}`;
  const payload = await adminRequest(path, { method: 'PATCH', body: patch, signal });
  return normalizeCredential(dataOf(payload, 'credential'));
}

/** Delete a credential at once; there is no recycle bin (204). */
export async function deleteCapabilityCredential(
  providerId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<void> {
  const path = `/capability-providers/${enc(providerId)}/credentials/${enc(credentialId)}`;
  await adminRequest(path, { method: 'DELETE', signal });
}

/** Probe one credential; the answer carries the refreshed row (lesson L-14). */
export async function testCapabilityCredential(
  providerId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<CredentialTestResult> {
  const base = `/capability-providers/${enc(providerId)}/credentials/${enc(credentialId)}`;
  const payload = await adminRequest(`${base}/test`, { method: 'POST', signal });
  return normalizeCredentialTest(dataOf(payload, 'credential test'));
}

/**
 * Enable, disable, delete, reset or test several credentials. A `scope` delete must carry the
 * `expectedCount` the administrator confirmed; the server answers `409 scope_changed` (with
 * the real `actual`) when the pool changed since.
 */
export async function bulkCapabilityCredentials(
  providerId: string,
  request: BulkCredentialRequest,
  signal?: AbortSignal,
): Promise<BulkCredentialResult> {
  const path = `/capability-providers/${enc(providerId)}/credentials/bulk`;
  const payload = await adminRequest(path, { method: 'POST', body: request, signal });
  return normalizeBulkResult(dataOf(payload, 'bulk result'));
}

/**
 * Everything that happened to one capability, newest first: its own switch, tiers and quotas
 * plus every upstream's history, deleted upstreams included (RW-4). One request, one cursor.
 */
export async function listCapabilityActivity(
  capabilityId: CapabilityId,
  query: CapabilityActivityQuery = {},
  signal?: AbortSignal,
): Promise<EventPage> {
  const { isCapabilityLevelOnly, ...filters } = query;
  const base = toQueryString({ ...filters });
  // An empty `providerId` is how the server says "no upstream"; the query helper drops blanks.
  const levelOnly = isCapabilityLevelOnly ? `${base === '' ? '?' : '&'}providerId=` : '';
  const path = `/capabilities/${enc(capabilityId)}/events${base}${levelOnly}`;
  return readPage(path, normalizeEvent, signal);
}

/** The upstream's timeline: health changes, key changes, tests. */
export async function listCapabilityEvents(
  providerId: string,
  query: CapabilityEventQuery = {},
  signal?: AbortSignal,
): Promise<EventPage> {
  const path = `/capability-providers/${enc(providerId)}/events${toQueryString({ ...query })}`;
  return readPage(path, normalizeEvent, signal);
}
