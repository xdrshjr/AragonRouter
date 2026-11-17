/**
 * The one mapping from database rows to wire shapes (spec §5.1 iron rule 5).
 *
 * `/api/v1`, `/api/me` and `/api/admin` all build their payloads here, so a field cannot be
 * renamed on one surface and forgotten on another (lesson L-2). The matching interfaces live
 * in `view-types.ts`; the console's mirror of them is compared against these handlers by a
 * contract test. Time is epoch ms throughout.
 */

import { getApiKey } from '@/lib/apikeys';
import { queryAll } from '@/lib/db';
import { readProviderEgress } from '@/lib/egress/binding';
import { getNodeRow } from '@/lib/egress/nodes/repository';
import type { UserTier } from '@/lib/types';
import { DEFAULT_USER_TIER, USER_TIERS } from '@/lib/types';
import { getUserById } from '@/lib/users';
import { topStorageUsers, totalBytes, type StorageUsage } from './assets/repository';
import {
  isCapabilityAllowedForTier,
  listCapabilities,
  listCapabilityGrants,
} from './catalog';
import type { CapabilityEventPublic } from './credentials/events';
import type { ProbeResult } from './credentials/probe';
import { emptyPoolCounts } from './credentials/repository';
import type { CapabilityCredentialListRow, CapabilityPoolCounts } from './credentials/repository';
import { limitsFor } from './limits';
import type { ParamField } from './types';
import { listEnabledProviders, listProviderPoolSummaries } from './providers/repository';
import { parseProviderParams } from './providers/repository';
import { computeAllReadiness } from './readiness';
import { CAPABILITY_REGISTRY } from './registry';
import { dayStartOf, getQuotaView, type QuotaOverride, type QuotaScope } from './quota';
import type {
  Attribution,
  CapabilityId,
  CapabilityProviderRow,
  MediaAssetRow,
  MediaCaller,
  MediaJobRow,
  ProviderPreset,
  ReadinessState,
  UnavailableReason,
} from './types';
import { CAPABILITY_IDS } from './types';
import type {
  AssetAdminDto,
  AssetDto,
  AssetUsageDto,
  CapabilityAdminDto,
  CapabilityClientDto,
  CredentialDto,
  CredentialState,
  CredentialSummaryDto,
  EgressSummaryDto,
  EventDto,
  JobDto,
  JobParamsDto,
  ParamFieldDto,
  PoolSummaryDto,
  PresetDto,
  ProbeResultDto,
  ProbeSummaryDto,
  ProviderDto,
  QuotaOverrideDto,
} from './view-types';

const ASSET_URL_PREFIX = '/api/v1/media/assets/';
const PRESET_LABELS: Readonly<Record<string, { en: string; zh: string }>> = {
  'ark-seedream': { en: 'Volcengine ARK Seedream', zh: '火山方舟 Seedream' },
  'ark-seedance': { en: 'Volcengine ARK Seedance', zh: '火山方舟 Seedance' },
  'volcano-tts': { en: 'Volcengine TTS', zh: '火山引擎语音合成' },
  unsplash: { en: 'Unsplash', zh: 'Unsplash' },
  pexels: { en: 'Pexels', zh: 'Pexels' },
  freesound: { en: 'Freesound', zh: 'Freesound' },
};

/* ------------------------------------------------------------------ assets */

function parseAttribution(json: string | null): Attribution | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<Attribution>;
    if (typeof parsed.source !== 'string') return null;
    return {
      source: parsed.source,
      text: typeof parsed.text === 'string' ? parsed.text : '',
      url: typeof parsed.url === 'string' ? parsed.url : '',
    };
  } catch {
    // The column is written by this module; a malformed value only drops the credit line.
    return null;
  }
}

/** An asset as members and API clients see it. */
export function describeAsset(row: MediaAssetRow): AssetDto {
  return {
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    bytes: Number(row.bytes),
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    url: `${ASSET_URL_PREFIX}${row.id}`,
    title: row.title,
    origin: row.origin,
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    attribution: parseAttribution(row.attribution_json),
  };
}

/**
 * An asset as an administrator sees it. The title of a generated asset is the first 200
 * characters of the prompt (or the speech text) that made it, so it is dropped here exactly
 * like `params.prompt` of a job (RV-24); an ingested asset's title is a public credit line
 * and a live test's is a fixed sample, both safe to show.
 */
function describeAssetForAdmin(row: MediaAssetRow): AssetDto {
  const dto = describeAsset(row);
  return row.origin === 'generated' ? { ...dto, title: null } : dto;
}

/** The admin asset table adds ownership and the soft-delete flag. */
export function describeAdminAsset(row: MediaAssetRow): AssetAdminDto {
  return {
    ...describeAssetForAdmin(row),
    userId: row.user_id,
    ownerApiKeyId: row.owner_api_key_id,
    capabilityId: row.capability_id,
    providerId: row.provider_id,
    deleted: row.deleted_at !== null,
  };
}

/* ------------------------------------------------------------------ jobs */

interface StoredJobParams {
  prompt?: unknown;
  duration?: unknown;
  resolution?: unknown;
  aspectRatio?: unknown;
  mode?: unknown;
}

function readJobParams(json: string): StoredJobParams {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed !== null && typeof parsed === 'object' ? (parsed as StoredJobParams) : {};
  } catch {
    // params_json is written by the submit path; an unreadable value just shows blank fields.
    return {};
  }
}

function describeJobAsset(
  asset: MediaAssetRow | null | undefined,
  forAdmin: boolean,
): AssetDto | null {
  if (!asset) return null;
  return forAdmin ? describeAssetForAdmin(asset) : describeAsset(asset);
}

const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * A job as a client sees it.
 *
 * The admin view never carries the prompt (only its length): an administrator debugging a
 * failure needs who, which model and where it broke, not what a member wrote (RV-24).
 */
export function describeJob(
  row: MediaJobRow,
  options: { forAdmin: boolean; asset?: MediaAssetRow | null },
): JobDto {
  const stored = readJobParams(row.params_json);
  const prompt = asText(stored.prompt) ?? '';
  const params: JobParamsDto = {
    promptChars: prompt.length,
    duration: asNumber(stored.duration),
    resolution: asText(stored.resolution),
    aspectRatio: asText(stored.aspectRatio),
    mode: asText(stored.mode),
  };
  if (!options.forAdmin) params.prompt = prompt;
  const dto: JobDto = {
    id: row.id,
    capability: row.capability_id,
    status: row.status,
    phase: row.phase,
    model: row.model,
    params,
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
    asset: describeJobAsset(options.asset, options.forAdmin),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    deadlineAt: Number(row.deadline_at),
  };
  if (options.forAdmin) {
    dto.userId = row.user_id;
    dto.apiKeyId = row.api_key_id;
    dto.providerId = row.provider_id;
    dto.origin = row.origin;
  }
  return dto;
}

/* ------------------------------------------------------------------ credentials */

/**
 * How the console files a credential. Disabled and expired win over health (a disabled key
 * is out of the pool whatever it last did), then persistent failures, then cooling.
 */
export function credentialStateOf(row: CapabilityCredentialListRow, now: number): CredentialState {
  if (Number(row.enabled) === 0) return 'disabled';
  if (row.expires_at !== null && Number(row.expires_at) <= now) return 'expired';
  const cooling = row.cooldown_until !== null && Number(row.cooldown_until) > now;
  if (row.health === 'invalid' || row.health === 'exhausted') return row.health;
  return cooling ? 'cooling' : 'available';
}

const nullableNumber = (value: number | null): number | null =>
  value === null ? null : Number(value);

/** A credential row without its ciphertext or fingerprint. */
export function describeCredential(row: CapabilityCredentialListRow, now: number): CredentialDto {
  return {
    id: row.id,
    providerId: row.provider_id,
    label: row.label,
    keyHint: row.key_hint,
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
    health: row.health,
    state: credentialStateOf(row, now),
    consecutiveFailures: Number(row.consecutive_failures),
    cooldownUntil: nullableNumber(row.cooldown_until),
    lastStatus: nullableNumber(row.last_status),
    lastError: row.last_error,
    lastCheckedAt: nullableNumber(row.last_checked_at),
    lastCheckLatencyMs: nullableNumber(row.last_check_latency_ms),
    lastCheckOutcome: row.last_check_outcome,
    lastUsedAt: nullableNumber(row.last_used_at),
    lastSuccessAt: nullableNumber(row.last_success_at),
    lastFailureAt: nullableNumber(row.last_failure_at),
    successCount: Number(row.success_count),
    failureCount: Number(row.failure_count),
    note: row.note,
    expiresAt: nullableNumber(row.expires_at),
    rpmLimit: nullableNumber(row.rpm_limit),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** The filter-bar counters of a pool. */
export function describeCredentialSummary(counts: CapabilityPoolCounts): CredentialSummaryDto {
  return {
    total: counts.total,
    available: counts.available,
    cooling: counts.cooling,
    invalid: counts.invalid,
    exhausted: counts.exhausted,
    disabled: counts.disabled,
    expired: counts.expired,
    failed: counts.failed,
  };
}

/* ------------------------------------------------------------------ upstreams */

function poolSummaryOf(counts: CapabilityPoolCounts): PoolSummaryDto {
  return {
    total: counts.total,
    available: counts.available,
    cooling: counts.cooling,
    failed: counts.downCooling + counts.awaitingRecheck,
    disabled: counts.disabled,
    expired: counts.expired,
  };
}

function lastTestOf(row: CapabilityProviderRow): ProbeSummaryDto | null {
  if (row.last_test_outcome === null || row.last_test_at === null) return null;
  return {
    outcome: row.last_test_outcome,
    at: Number(row.last_test_at),
    latencyMs: nullableNumber(row.last_test_latency_ms),
    reason: row.last_test_reason,
  };
}

/** An upstream instance with its pool counters and egress summary (computed by the caller). */
export function describeProvider(
  row: CapabilityProviderRow,
  extra: { pool: CapabilityPoolCounts; egress: EgressSummaryDto; liveJobs: number },
): ProviderDto {
  return {
    id: row.id,
    capabilityId: row.capability_id,
    preset: row.preset,
    name: row.name,
    baseUrl: row.base_url,
    params: { ...parseProviderParams(row) },
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
    timeoutMs: Number(row.timeout_ms),
    keyStrategy: row.key_strategy,
    keyMaxAttempts: Number(row.key_max_attempts),
    pool: poolSummaryOf(extra.pool),
    egress: extra.egress,
    liveJobs: extra.liveJobs,
    lastTest: lastTestOf(row),
    lastLive:
      row.last_live_at === null
        ? null
        : { ok: Number(row.last_live_ok) === 1, at: Number(row.last_live_at) },
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function describeParamField(field: ParamField): ParamFieldDto {
  return { ...field };
}

/** One-line description of a probe for the preset picker; never a full URL. */
function probeSummaryOf(preset: ProviderPreset): string {
  const { probe } = preset;
  if (probe.kind === 'synthesis') return 'Synthesises one character (a billed minimal call)';
  return `${probe.method} ${probe.path}`;
}

/** A preset as the "new upstream" form reads it. */
export function describePreset(preset: ProviderPreset): PresetDto {
  return {
    id: preset.id,
    capabilityId: preset.capabilityId,
    label: PRESET_LABELS[preset.id] ?? { en: preset.id, zh: preset.id },
    defaultBaseUrl: preset.defaultBaseUrl,
    params: preset.params.map(describeParamField),
    verifyLevel: preset.verifyLevel,
    probeSummary: probeSummaryOf(preset),
    assetHostSuffixes: preset.assetHostSuffixes,
    docsUrl: preset.docsUrl,
  };
}

/* ------------------------------------------------------------------ events, quotas */

/** The one-line shape of an event; `actorLabel` is resolved by the caller. */
export function describeEvent(
  event: CapabilityEventPublic,
  actorLabel: string | null = null,
): EventDto {
  return { ...event, actorLabel, createdAt: Date.parse(event.createdAt) };
}

const USER_ACTOR_PREFIX = 'user:';

/**
 * A page of events for the console, each with the name of the administrator behind it. The
 * accounts are looked up once per distinct actor, not once per row: a long timeline is mostly
 * the same few people.
 */
export function describeEvents(events: readonly CapabilityEventPublic[]): EventDto[] {
  const labels = new Map<string, string | null>();
  const labelOf = (actor: string): string | null => {
    if (!actor.startsWith(USER_ACTOR_PREFIX)) return null;
    if (!labels.has(actor)) {
      labels.set(actor, getUserById(actor.slice(USER_ACTOR_PREFIX.length))?.username ?? null);
    }
    return labels.get(actor) ?? null;
  };
  return events.map((event) => describeEvent(event, labelOf(event.actor)));
}

export function describeQuotaOverride(
  override: QuotaOverride,
  scopeLabel: string,
): QuotaOverrideDto {
  return {
    scopeType: override.scope.scopeType,
    scopeId: override.scope.scopeId,
    scopeLabel,
    capabilityId: override.capabilityId,
    dailyLimit: override.dailyLimit,
    usedToday: override.used,
  };
}

/* ------------------------------------------------------------------ admin composites */

function liveJobCounts(): Map<string, number> {
  const rows = queryAll<{ provider_id: string; total: number }>(
    `SELECT provider_id, COUNT(*) AS total FROM media_jobs
      WHERE status IN ('queued', 'running') GROUP BY provider_id`,
  );
  return new Map(rows.map((row) => [row.provider_id, Number(row.total)]));
}

/**
 * How one upstream leaves the building, small enough for a list row. It reads the binding
 * only: the full per-airport health counts are the egress dialog's business.
 */
export function summarizeProviderEgress(providerId: string): EgressSummaryDto {
  const binding = readProviderEgress({ kind: 'capability', id: providerId });
  const pinned = binding.pinnedNodeId ? getNodeRow(binding.pinnedNodeId) : undefined;
  return {
    mode: binding.mode,
    strategy: binding.strategy,
    airportCount: binding.airports.length,
    pinnedNodeName: pinned?.name ?? null,
    allowDirectFallback: binding.allowDirectFallback,
  };
}

/**
 * Upstream rows with their pool counters, egress summary and live-job count.
 *
 * The pool counters and the job counts come from one aggregate query each, so a list of ten
 * upstreams is two queries plus the cheap per-row binding read, not ten of everything.
 */
export function describeProviders(
  rows: readonly CapabilityProviderRow[],
  now: number,
): ProviderDto[] {
  const pools = listProviderPoolSummaries(now);
  const liveJobs = liveJobCounts();
  return rows.map((row) =>
    describeProvider(row, {
      pool: pools.get(row.id) ?? emptyPoolCounts(),
      egress: summarizeProviderEgress(row.id),
      liveJobs: liveJobs.get(row.id) ?? 0,
    }),
  );
}

/** What a probe found out, with every optional field spelled as an explicit `null`. */
export function describeProbeResult(result: ProbeResult): ProbeResultDto {
  return {
    outcome: result.outcome,
    latencyMs: result.latencyMs,
    httpStatus: result.httpStatus ?? null,
    reason: result.reason ?? null,
    egressNodeName: result.egressNodeName ?? null,
  };
}

const NO_OWNER_LABEL = 'unowned';

/**
 * One storage holder of the top-ten list. A system-level key has no account, so it is filed
 * as `key:<id>`: unmistakably not a user id (the list filter would never match it).
 */
function describeStorageHolder(usage: StorageUsage): AssetUsageDto['topUsers'][number] {
  if (usage.userId !== null) {
    const label = getUserById(usage.userId)?.username ?? usage.userId;
    return { userId: usage.userId, label, bytes: usage.bytes };
  }
  if (usage.apiKeyId === null) return { userId: '', label: NO_OWNER_LABEL, bytes: usage.bytes };
  const label = getApiKey(usage.apiKeyId)?.name ?? usage.apiKeyId;
  return { userId: `key:${usage.apiKeyId}`, label, bytes: usage.bytes };
}

/** What the asset library holds in total and who holds most of it (at most ten). */
export function describeAssetUsage(): AssetUsageDto {
  return { totalBytes: totalBytes(), topUsers: topStorageUsers().map(describeStorageHolder) };
}

/* ------------------------------------------------------------------ capabilities */

const SERVING: ReadonlySet<ReadinessState> = new Set(['ready', 'degraded']);

function unavailableReasonFor(
  caller: MediaCaller,
  capabilityId: CapabilityId,
  state: { enabled: boolean; readiness: ReadinessState },
): UnavailableReason | null {
  if (!state.enabled) return 'capability_disabled';
  // The gate judges a restricted caller without a tier as the lowest one; the list must agree
  // with it, or a capability would be offered that the very next call refuses.
  const tier = caller.tier ?? DEFAULT_USER_TIER;
  const isTierBlocked = !caller.isUnscoped && !isCapabilityAllowedForTier(capabilityId, tier);
  if (isTierBlocked) return 'tier_denied';
  return SERVING.has(state.readiness) ? null : 'capability_not_configured';
}

/**
 * `GET /api/v1/capabilities`: the six capabilities as this caller may use them.
 *
 * Carries availability, limits (the only source of form enumerations) and the caller's own
 * quota. Nothing here identifies an upstream or a credential.
 */
export function describeCapabilitiesFor(caller: MediaCaller, now: number): CapabilityClientDto[] {
  const rows = new Map(listCapabilities().map((row) => [row.id, row]));
  const readiness = computeAllReadiness(now);
  return CAPABILITY_IDS.map((id) => {
    const definition = CAPABILITY_REGISTRY[id];
    const enabled = Number(rows.get(id)?.enabled ?? 0) === 1;
    const reason = unavailableReasonFor(caller, id, { enabled, readiness: readiness[id].state });
    const ready = listEnabledProviders(id).map((provider) => ({
      preset: provider.preset,
      params: parseProviderParams(provider),
    }));
    return {
      id,
      kind: definition.kind,
      label: definition.label,
      enabled,
      available: reason === null,
      unavailableReason: reason,
      limits: limitsFor(id, ready),
      quota: getQuotaView(caller, id, now),
    };
  });
}

interface TodayRow {
  capability: string;
  calls: number;
  errors: number;
}

function todayCounts(now: number): Map<string, { calls: number; errors: number }> {
  const rows = queryAll<TodayRow>(
    `SELECT capability,
            COUNT(*) AS calls,
            COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), 0) AS errors
       FROM request_logs
      WHERE capability IS NOT NULL AND created_at >= ?
      GROUP BY capability`,
    [dayStartOf(now)],
  );
  return new Map(
    rows.map((row) => [row.capability, { calls: Number(row.calls), errors: Number(row.errors) }]),
  );
}

function isTested(capabilityId: CapabilityId): boolean {
  return listEnabledProviders(capabilityId).some(
    (provider) => provider.last_test_outcome === 'ok' || Number(provider.last_live_ok) === 1,
  );
}

/** `GET /api/admin/capabilities`: the six-row matrix. */
export function describeCapabilitiesForAdmin(now: number): CapabilityAdminDto[] {
  const rows = new Map(listCapabilities().map((row) => [row.id, row]));
  const readiness = computeAllReadiness(now);
  const grants = listCapabilityGrants();
  const today = todayCounts(now);
  return CAPABILITY_IDS.map((id) => {
    const definition = CAPABILITY_REGISTRY[id];
    const row = rows.get(id);
    const grantRow = grants[id] ?? ({} as Record<UserTier, boolean>);
    return {
      id,
      kind: definition.kind,
      label: definition.label,
      quotaUnit: definition.quotaUnit,
      enabled: Number(row?.enabled ?? 0) === 1,
      defaultDailyLimit: Number(row?.default_daily_limit ?? definition.defaultDailyLimit),
      readiness: readiness[id],
      grants: Object.fromEntries(
        USER_TIERS.map((tier) => [tier, grantRow[tier] !== false]),
      ) as Record<UserTier, boolean>,
      today: today.get(id) ?? { calls: 0, errors: 0 },
      sortOrder: Number(row?.sort_order ?? definition.sortOrder),
      tested: isTested(id),
    };
  });
}
