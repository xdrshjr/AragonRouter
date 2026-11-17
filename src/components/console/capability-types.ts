/**
 * Console mirror of the media plane's wire shapes (`src/lib/media/view-types.ts`).
 *
 * The console never imports `@/lib/**` (the boundary test enforces it), so the shapes are
 * restated here and a contract test compares them with what the real handlers return - a field
 * renamed on one side fails a test instead of blanking a page (lesson L-2).
 */

export type CapabilityId =
  | 'ai_image'
  | 'ai_video'
  | 'tts'
  | 'image_search'
  | 'video_search'
  | 'audio_search';

export const CAPABILITY_IDS: readonly CapabilityId[] = [
  'ai_image',
  'ai_video',
  'tts',
  'image_search',
  'video_search',
  'audio_search',
] as const;

export type CapabilityKind = 'generate' | 'async' | 'stream' | 'search';
export type QuotaUnit = 'image' | 'video' | 'thousand_chars' | 'search';
export type AssetKind = 'image' | 'video' | 'audio';
export type AssetOrigin = 'generated' | 'ingest' | 'admin_test';
export type UserTier = 'basic' | 'standard' | 'premium';
export type KeyStrategyName = 'failover' | 'round-robin' | 'random';
export type VerifyLevel = 'free' | 'billed_minimal';
export type UnavailableReason = 'capability_disabled' | 'tier_denied' | 'capability_not_configured';
export type ReadinessState =
  | 'off'
  | 'no_provider'
  | 'no_credential'
  | 'down'
  | 'degraded'
  | 'ready';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'expired' | 'cancelled';
export type JobPhase = 'queued' | 'generating' | 'downloading' | 'ready';
export type JobOrigin = 'api' | 'admin_test';
export type JobErrorCode =
  | 'submission_unknown'
  | 'upstream_generation_failed'
  | 'upstream_task_expired'
  | 'local_deadline_exceeded'
  | 'asset_download_failed'
  | 'invalid_provider_response';
export type ProbeOutcome =
  | 'ok'
  | 'invalid_credentials'
  | 'not_entitled'
  | 'rate_limited'
  | 'unreachable'
  | 'upstream_error'
  | 'unverifiable';
export type CapabilityCredentialHealth =
  | 'unknown'
  | 'ok'
  | 'rate_limited'
  | 'invalid'
  | 'exhausted'
  | 'error';

export interface Attribution {
  source: string;
  text: string;
  url: string;
}

export interface ReadinessCounts {
  providers: number;
  enabledProviders: number;
  credentials: number;
  serviceable: number;
  healthy: number;
  downCooling: number;
  awaitingRecheck: number;
  cooling: number;
}

export interface Readiness {
  state: ReadinessState;
  reason: string;
  counts: ReadinessCounts;
}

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
  /** The field is mandatory while another field holds this value (the video custom model). */
  requiredWhen?: { field: string; equals: string };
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
  /** The administrator's account name; `null` for a subsystem or a removed account. */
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

/* ------------------------------------------------------------------ *
 * Console-only additions: request payloads, pages and the pool limits
 * the forms enforce before the server has the last word.
 * ------------------------------------------------------------------ */

/** Every error code of the media plane (spec 7.5); the copy table is keyed by it. */
export type MediaErrorCode =
  | 'invalid_request'
  | 'text_too_long'
  | 'invalid_cursor'
  | 'no_credential'
  | 'confirm_required'
  | 'authentication_error'
  | 'capability_disabled'
  | 'tier_denied'
  | 'not_found'
  | 'job_already_finished'
  | 'scope_changed'
  | 'conflict'
  | 'request_too_large'
  | 'asset_too_large'
  | 'storage_quota_exceeded'
  | 'unsupported_media'
  | 'content_rejected'
  | 'quota_exceeded'
  | 'too_many_inflight'
  | 'too_many_jobs'
  | 'upstream_rate_limited'
  | 'probe_throttled'
  | 'upstream_unavailable'
  | 'invalid_provider_response'
  | 'capability_not_configured'
  | 'capability_unavailable'
  | 'egress_unavailable'
  | 'upstream_timeout';

export const USER_TIERS: readonly UserTier[] = ['basic', 'standard', 'premium'] as const;
export const PROBE_OUTCOMES: readonly ProbeOutcome[] = [
  'ok',
  'invalid_credentials',
  'not_entitled',
  'rate_limited',
  'unreachable',
  'upstream_error',
  'unverifiable',
] as const;
export const JOB_STATUSES: readonly JobStatus[] = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'expired',
  'cancelled',
] as const;

/** Pool and form limits; the server stays the authority, the forms only avoid a round trip. */
export const CAPABILITY_CREDENTIALS_MAX = 500;
export const PROBE_BATCH_MAX = 25;
export const PROVIDERS_PER_CAPABILITY_MAX = 10;
export const PROVIDER_NAME_MAX = 64;
export const PROVIDER_TIMEOUT_MIN_MS = 1000;
export const PROVIDER_TIMEOUT_MAX_MS = 900_000;
export const PROVIDER_TIMEOUT_DEFAULT_MS = 120_000;
export const KEY_MAX_ATTEMPTS_MIN = 1;
export const KEY_MAX_ATTEMPTS_MAX = 10;
export const KEY_MAX_ATTEMPTS_DEFAULT = 3;
export const CREDENTIAL_LABEL_MAX = 64;
export const CREDENTIAL_NOTE_MAX = 200;

export type TierGrants = Record<UserTier, boolean>;

/** `PATCH /api/admin/capabilities/{id}` body. */
export interface UpdateCapabilityPayload {
  enabled?: boolean;
  /** `0` = unlimited. */
  defaultDailyLimit?: number;
}

/** `POST /api/admin/capability-providers` body. */
export interface CreateCapabilityProviderPayload {
  capabilityId: CapabilityId;
  preset: string;
  name: string;
  baseUrl?: string;
  params?: Record<string, string>;
  timeoutMs?: number;
  keyStrategy?: KeyStrategyName;
  keyMaxAttempts?: number;
  enabled?: boolean;
}

/** `PATCH /api/admin/capability-providers/{id}` body; `position` is the target index. */
export interface UpdateCapabilityProviderPayload {
  name?: string;
  baseUrl?: string;
  params?: Record<string, string>;
  timeoutMs?: number;
  keyStrategy?: KeyStrategyName;
  keyMaxAttempts?: number;
  enabled?: boolean;
  position?: number;
}

/** The `status` list filter of a pool: a credential state, or every failed one. */
export type CredentialStatusFilter = CredentialState | 'failed';
export type CredentialSortKey =
  | 'priority'
  | 'label'
  | 'health'
  | 'lastUsed'
  | 'lastChecked'
  | 'latency'
  | 'failures'
  | 'expires'
  | 'created';

export interface CapabilityCredentialQuery {
  status?: CredentialStatusFilter;
  q?: string;
  sort?: CredentialSortKey;
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface CredentialPage {
  data: CredentialDto[];
  /** Rows matching the filters. */
  total: number;
  /** Counters of the whole pool, whatever the filters. */
  summary: CredentialSummaryDto;
}

/** One key, or a pasted list; the server counts what it took. */
export type AddCredentialsInput =
  | {
      key: string;
      label?: string;
      note?: string;
      expiresAt?: number;
      rpmLimit?: number;
    }
  | { keys: string; labelPrefix?: string };

export interface InvalidKeyLine {
  line: number;
  reason: string;
}

export interface AddCredentialsResult {
  added: number;
  duplicates: number;
  invalid: InvalidKeyLine[];
  invalidTotal: number;
}

export interface UpdateCredentialPayload {
  label?: string;
  note?: string | null;
  enabled?: boolean;
  expiresAt?: number | null;
  rpmLimit?: number | null;
  position?: number;
}

export type BulkCredentialAction = 'enable' | 'disable' | 'delete' | 'reset' | 'test';

export interface BulkCredentialRequest {
  action: BulkCredentialAction;
  ids?: string[];
  scope?: { status: CredentialStatusFilter };
  /** Required by a destructive action over a `scope`: the count the administrator confirmed. */
  expectedCount?: number;
}

export interface BulkCredentialResult {
  affected: number;
  skipped: number;
}

export interface CredentialTestResult {
  result: ProbeResultDto;
  credential: CredentialDto;
}

export interface CapabilityEventQuery {
  limit?: number;
  cursor?: string;
  kind?: string;
  credentialId?: string;
}

export interface EventPage {
  data: EventDto[];
  nextCursor: string | null;
}

/**
 * Query of one capability's activity feed. `providerId` narrows it to one upstream;
 * `isCapabilityLevelOnly` to the events that belong to no upstream (switch, tiers, quotas).
 */
export interface CapabilityActivityQuery {
  limit?: number;
  cursor?: string;
  kind?: string;
  providerId?: string;
  isCapabilityLevelOnly?: boolean;
}

export interface CapabilityJobQuery {
  status?: JobStatus;
  capabilityId?: CapabilityId;
  userId?: string;
  limit?: number;
  cursor?: string;
}

export interface JobPage {
  data: JobDto[];
  nextCursor: string | null;
}

export interface JobCancelResult {
  job: JobDto;
  /** Always true: the upstream task is not cancelled and keeps billing. */
  upstreamStillRunning: boolean;
  notice: string | null;
}

export interface QuotaScopeKey {
  scopeType: 'user' | 'key';
  scopeId: string;
  capabilityId: CapabilityId;
}

export interface UpsertQuotaPayload extends QuotaScopeKey {
  /** `0` = unlimited. */
  dailyLimit: number;
}

export interface MediaAssetQuery {
  userId?: string;
  kind?: AssetKind;
  limit?: number;
  cursor?: string;
}

export interface AssetPage {
  data: AssetAdminDto[];
  nextCursor: string | null;
  usage: AssetUsageDto;
}

export interface ProbeRequest {
  credentialId?: string;
}

export interface LiveTestRequest {
  credentialId?: string;
  confirmBilled?: boolean;
}
