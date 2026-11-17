import type {
  AssetPage,
  CapabilityJobQuery,
  JobCancelResult,
  JobPage,
  MediaAssetQuery,
  PurgeReportDto,
  QuotaOverrideDto,
  QuotaScopeKey,
  UpsertQuotaPayload,
} from '@/components/console/capability-types';
import { dataOf, listOf } from './airports-shapes';
import {
  normalizeAdminAsset,
  normalizeCancelResult,
  normalizeJob,
  normalizePurgeReport,
  normalizeQuota,
  normalizeUsage,
} from './capability-media-shapes';
import { enc, readPage, toQueryString } from './capability-query';
import { adminRequest } from './transport';

/**
 * The jobs, quotas and assets half of the media plane's admin client (spec 6.4); the
 * capabilities, upstreams and credentials are in `capability.ts`. Every answer is normalised
 * before a component sees it (lesson L-2).
 */

/** Video jobs of the whole site, newest first. */
export async function listCapabilityJobs(
  query: CapabilityJobQuery = {},
  signal?: AbortSignal,
): Promise<JobPage> {
  return readPage(`/capability-jobs${toQueryString({ ...query })}`, normalizeJob, signal);
}

/**
 * Cancel a job locally (202). The upstream task is NOT cancelled: it keeps running and
 * billing, which is why the answer always carries `upstreamStillRunning`.
 */
export async function cancelCapabilityJob(
  id: string,
  signal?: AbortSignal,
): Promise<JobCancelResult> {
  const path = `/capability-jobs/${enc(id)}/cancel`;
  const payload = await adminRequest(path, { method: 'POST', signal });
  return normalizeCancelResult(dataOf(payload, 'job cancel'));
}

/** The per-account or per-key daily limit overrides of the site. */
export async function listCapabilityQuotas(
  scopeType: 'user' | 'key',
  signal?: AbortSignal,
): Promise<QuotaOverrideDto[]> {
  const path = `/capability-quotas${toQueryString({ scopeType })}`;
  const { rows } = listOf(await adminRequest(path, { signal }), 'quotas');
  return rows.map(normalizeQuota);
}

/** Set an override; `0` means unlimited. */
export async function putCapabilityQuota(
  input: UpsertQuotaPayload,
  signal?: AbortSignal,
): Promise<QuotaOverrideDto> {
  const payload = await adminRequest('/capability-quotas', {
    method: 'PUT',
    body: input,
    signal,
  });
  return normalizeQuota(dataOf(payload, 'quota'));
}

/** Remove an override: the scope inherits the default again (204). */
export async function deleteCapabilityQuota(
  scope: QuotaScopeKey,
  signal?: AbortSignal,
): Promise<void> {
  const path = `/capability-quotas${toQueryString({ ...scope })}`;
  await adminRequest(path, { method: 'DELETE', signal });
}

/** The site's media assets, newest first, with total usage and the ten largest owners. */
export async function listAdminMediaAssets(
  query: MediaAssetQuery = {},
  signal?: AbortSignal,
): Promise<AssetPage> {
  const payload = await adminRequest(`/media-assets${toQueryString({ ...query })}`, { signal });
  const { rows, nextCursor } = listOf(payload, 'assets');
  const { usage } = payload as { usage?: unknown };
  return { data: rows.map(normalizeAdminAsset), nextCursor, usage: normalizeUsage(usage) };
}

/** Soft-delete one asset (204); the file goes after the grace period. */
export async function deleteAdminMediaAsset(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/media-assets/${enc(id)}`, { method: 'DELETE', signal });
}

/**
 * Purge expired assets. With `dryRun` nothing is removed and the report says what would be,
 * which is what the confirmation dialog shows before the real run.
 */
export async function purgeAdminMediaAssets(
  options: { dryRun: boolean },
  signal?: AbortSignal,
): Promise<PurgeReportDto> {
  const payload = await adminRequest('/media-assets/purge', {
    method: 'POST',
    body: options,
    signal,
  });
  return normalizePurgeReport(dataOf(payload, 'purge report'));
}

/**
 * The same-origin URL of an asset's bytes. `<img>` and `<audio>` cannot send headers, but the
 * session cookie rides along, which is how the client surface authorises them (lesson L-8).
 */
export function mediaAssetUrl(assetId: string): string {
  return `/api/v1/media/assets/${enc(assetId)}`;
}
