/**
 * Wire shapes of the media plane (spec §7): what the three API surfaces return.
 *
 * `/api/v1`, `/api/me` and `/api/admin` all build their payloads through `view.ts` from
 * these interfaces, and the console keeps a mirrored copy in `capability-types.ts` that a
 * contract test compares against the real handlers (lesson L-2: an envelope or a field name
 * that drifts between server and console blanks the whole page).
 *
 * Times are epoch milliseconds, ids are opaque strings, asset URLs are relative paths.
 */

import type {
  AssetKind,
  AssetOrigin,
  Attribution,
  CapabilityCredentialHealth,
  CapabilityId,
  CapabilityKind,
  JobErrorCode,
  JobOrigin,
  JobPhase,
  JobStatus,
  KeyStrategyName,
  ProbeOutcome,
  QuotaUnit,
  Readiness,
  UnavailableReason,
  VerifyLevel,
} from './types';
import type { UserTier } from '@/lib/types';

/** An asset as any surface returns it. */
export interface AssetDto {
  id: string;
  kind: AssetKind;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Relative path `/api/v1/media/assets/{id}`; needs a key or the session cookie. */
  url: string;
  title: string | null;
  origin: AssetOrigin;
  createdAt: number;
  expiresAt: number | null;
  attribution: Attribution | null;
}

/** Parameters echoed on a job. `prompt` is present for the owner, absent for the admin view. */
export interface JobParamsDto {
  prompt?: string;
  /** Always present: the admin view shows the length instead of the text (RV-24). */
  promptChars: number;
  duration: number | null;
  resolution: string | null;
  aspectRatio: string | null;
  mode: string | null;
}

export interface JobDto {
  id: string;
  capability: string;
  status: JobStatus;
  phase: JobPhase | null;
  model: string | null;
  params: JobParamsDto;
  error: { code: JobErrorCode; message: string | null } | null;
  asset: AssetDto | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  deadlineAt: number;
  /** Admin view only. */
  userId?: string | null;
  apiKeyId?: string | null;
  providerId?: string | null;
  origin?: JobOrigin;
}

/* ------------------------------------------------------------------ *
 * Client surface: GET /api/v1/capabilities
 * ------------------------------------------------------------------ */

export interface CapabilityQuotaDto {
  unit: QuotaUnit;
  /** `0` = unlimited. */
  dailyLimit: number;
  used: number;
  /** `null` when unlimited. */
  remaining: number | null;
  /** Next UTC midnight. */
  resetsAt: number;
}

/** What a client may know of a capability: availability and limits, never an upstream. */
export interface CapabilityClientDto {
  id: CapabilityId;
  kind: CapabilityKind;
  label: { en: string; zh: string };
  enabled: boolean;
  available: boolean;
  unavailableReason: UnavailableReason | null;
  /** The only source of form enumerations; clients never hard-code sizes or voices. */
  limits: Record<string, unknown>;
  quota: CapabilityQuotaDto;
}

/* ------------------------------------------------------------------ *
 * Admin surface
 * ------------------------------------------------------------------ */

export interface CapabilityAdminDto {
  id: CapabilityId;
  kind: CapabilityKind;
  label: { en: string; zh: string };
  quotaUnit: QuotaUnit;
  enabled: boolean;
  defaultDailyLimit: number;
  readiness: Readiness;
  grants: Record<UserTier, boolean>;
  today: { calls: number; errors: number };
  sortOrder: number;
  /** True when an enabled upstream has a passing probe or live test (checklist step 3). */
  tested: boolean;
}

export interface ParamFieldDto {
  name: string;
  kind: 'text' | 'choice';
  labelKey: string;
  required: boolean;
  default?: string;
  choices?: readonly string[];
  pattern?: string;
}

export interface PresetDto {
  id: string;
  capabilityId: CapabilityId;
  label: { en: string; zh: string };
  defaultBaseUrl: string;
  params: readonly ParamFieldDto[];
  verifyLevel: VerifyLevel;
  /** One-line, human description of the probe (never a URL with a key). */
  probeSummary: string;
  assetHostSuffixes: readonly string[];
  docsUrl: string;
}

export interface PoolSummaryDto {
  total: number;
  available: number;
  cooling: number;
  /** `invalid` or `exhausted`. */
  failed: number;
  disabled: number;
  expired: number;
}

export interface EgressSummaryDto {
  mode: 'direct' | 'airport';
  strategy: KeyStrategyName;
  airportCount: number;
  pinnedNodeName: string | null;
  allowDirectFallback: boolean;
}

export interface ProbeSummaryDto {
  outcome: ProbeOutcome;
  at: number;
  latencyMs: number | null;
  reason: string | null;
}

export interface ProviderDto {
  id: string;
  capabilityId: CapabilityId;
  preset: string;
  name: string;
  baseUrl: string;
  params: Record<string, unknown>;
  enabled: boolean;
  position: number;
  timeoutMs: number;
  keyStrategy: KeyStrategyName;
  keyMaxAttempts: number;
  pool: PoolSummaryDto;
  egress: EgressSummaryDto;
  /** Jobs still queued or running on this upstream: shown in the delete confirmation. */
  liveJobs: number;
  lastTest: ProbeSummaryDto | null;
  lastLive: { ok: boolean; at: number } | null;
  createdAt: number;
  updatedAt: number;
}

/** How the console files a credential; also the `status` list filter. */
export type CredentialState =
  | 'available'
  | 'cooling'
  | 'invalid'
  | 'exhausted'
  | 'disabled'
  | 'expired';

export interface CredentialDto {
  id: string;
  providerId: string;
  label: string;
  /** Masked tail only, e.g. `****abcd`. The secret is never returned. */
  keyHint: string;
  enabled: boolean;
  position: number;
  health: CapabilityCredentialHealth;
  state: CredentialState;
  consecutiveFailures: number;
  cooldownUntil: number | null;
  lastStatus: number | null;
  lastError: string | null;
  lastCheckedAt: number | null;
  lastCheckLatencyMs: number | null;
  lastCheckOutcome: ProbeOutcome | null;
  lastUsedAt: number | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  successCount: number;
  failureCount: number;
  note: string | null;
  expiresAt: number | null;
  rpmLimit: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CredentialSummaryDto {
  total: number;
  available: number;
  cooling: number;
  invalid: number;
  exhausted: number;
  disabled: number;
  expired: number;
  failed: number;
}

export interface EventDto {
  id: string;
  capabilityId: string;
  providerId: string;
  credentialId: string;
  label: string;
  kind: string;
  fromHealth: string | null;
  toHealth: string | null;
  status: number | null;
  detail: string | null;
  actor: string;
  /**
   * The account name behind a `user:<id>` actor; `null` for a subsystem (`system:*`) and for an
   * account that has since been removed, which the console words generically (RW-4).
   */
  actorLabel: string | null;
  createdAt: number;
}

export interface QuotaOverrideDto {
  scopeType: 'user' | 'key';
  scopeId: string;
  scopeLabel: string;
  capabilityId: CapabilityId;
  /** `0` = unlimited. */
  dailyLimit: number;
  usedToday: number;
}

export interface ProbeResultDto {
  outcome: ProbeOutcome;
  latencyMs: number;
  httpStatus: number | null;
  reason: string | null;
  egressNodeName: string | null;
}

export interface LiveTestResultDto {
  ok: boolean;
  outcome: ProbeOutcome | null;
  failure: string | null;
  latencyMs: number;
  credentialLabel: string;
  egress: { nodeName: string } | null;
  /** Exactly one of these is set for a successful test, depending on the capability. */
  preview: {
    assetId?: string;
    jobId?: string;
    items?: Array<Record<string, unknown>>;
  } | null;
  error: { code: string; message: string } | null;
}

export interface AssetUsageDto {
  totalBytes: number;
  /** At most ten, largest first. */
  topUsers: Array<{ userId: string; label: string; bytes: number }>;
}

export interface PurgeReportDto {
  softDeleted: number;
  rowsRemoved: number;
  filesRemoved: number;
  bytesFreed: number;
}

/** Admin asset row: the member shape plus who owns it. */
export interface AssetAdminDto extends AssetDto {
  userId: string | null;
  ownerApiKeyId: string | null;
  capabilityId: string | null;
  providerId: string | null;
  deleted: boolean;
}
