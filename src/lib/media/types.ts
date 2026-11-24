/**
 * Shared types of the AI media capability plane (spec §3, §5, §8).
 *
 * Everything the gateway, the routes and the console need to agree on lives here: the
 * closed vocabularies (capability ids, readiness states, denial reasons, probe outcomes,
 * job states), the database row shapes and the preset declaration. Behaviour lives in the
 * other modules; this file has no runtime imports so it can be loaded from anywhere.
 */

import type { UserTier } from '@/lib/types';

/* ------------------------------------------------------------------ *
 * Capabilities
 * ------------------------------------------------------------------ */

/** The six capabilities of the first tranche, in seed order. */
export const CAPABILITY_IDS = [
  'ai_image',
  'ai_video',
  'tts',
  'image_search',
  'video_search',
  'audio_search',
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export function isCapabilityId(value: unknown): value is CapabilityId {
  return typeof value === 'string' && (CAPABILITY_IDS as readonly string[]).includes(value);
}

/** Call shape: synchronous generation, asynchronous job, audio stream, paged search. */
export type CapabilityKind = 'generate' | 'async' | 'stream' | 'search';

/** What one unit of the daily quota counts. */
export type QuotaUnit = 'image' | 'video' | 'thousand_chars' | 'search';

/** Kind of file the asset library stores. */
export type AssetKind = 'image' | 'video' | 'audio';

export type AssetOrigin = 'generated' | 'ingest' | 'admin_test';

/* ------------------------------------------------------------------ *
 * Readiness, denial, failure, probe
 * ------------------------------------------------------------------ */

/** §3.2, evaluated in this order; the first match wins. */
export type ReadinessState =
  | 'off'
  | 'no_provider'
  | 'no_credential'
  | 'down'
  | 'degraded'
  | 'ready';

/** Counts the admin console shows next to a readiness badge. */
export interface ReadinessCounts {
  providers: number;
  enabledProviders: number;
  credentials: number;
  /** Enabled, unexpired credentials: the ones traffic may use. */
  serviceable: number;
  healthy: number;
  /** `invalid` / `exhausted` and still inside their cooldown. */
  downCooling: number;
  /** `invalid` / `exhausted` with the cooldown over: waiting for one real success. */
  awaitingRecheck: number;
  /** Any credential with an unexpired cooldown, whatever its health. */
  cooling: number;
}

export interface Readiness {
  state: ReadinessState;
  /** Stable machine reason: also the key suffix of the human copy. */
  reason: string;
  counts: ReadinessCounts;
}

/** Why a request was refused before any upstream was touched (§5.4). */
export type DenialReason =
  | 'capability_disabled'
  | 'tier_denied'
  | 'not_configured'
  | 'too_many_inflight'
  | 'too_many_jobs'
  | 'quota_exceeded';

/** Reasons the client-facing capability list can report as `unavailableReason`. */
export type UnavailableReason = 'capability_disabled' | 'tier_denied' | 'capability_not_configured';

/** The classifier's verdict on one upstream answer (§5.9). */
export type CapabilityFailure =
  | 'invalid_request'
  | 'content_rejected'
  | 'rate_limited'
  | 'invalid_credentials'
  | 'quota_exhausted'
  | 'not_entitled'
  | 'upstream_misconfigured'
  | 'upstream_error'
  | 'timeout'
  | 'unreachable'
  | 'submission_unknown'
  | 'invalid_provider_response'
  | 'aborted';

/** Who has to act next after a failed attempt. */
export type RetryKind = 'none' | 'credential' | 'provider' | 'node';

/** The seven answers a credential probe can give; it never reports a made-up `ok`. */
export const PROBE_OUTCOMES = [
  'ok',
  'invalid_credentials',
  'not_entitled',
  'rate_limited',
  'unreachable',
  'upstream_error',
  'unverifiable',
] as const;

export type ProbeOutcome = (typeof PROBE_OUTCOMES)[number];

/** Whether a probe may spend money to prove the key works. */
export type VerifyLevel = 'free' | 'billed_minimal';

/* ------------------------------------------------------------------ *
 * Jobs
 * ------------------------------------------------------------------ */

export const JOB_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'expired',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_PHASES = ['queued', 'generating', 'downloading', 'ready'] as const;
export type JobPhase = (typeof JOB_PHASES)[number];

/** Statuses a job can still leave. */
export const LIVE_JOB_STATUSES: readonly JobStatus[] = ['queued', 'running'] as const;

/** The six task-level error codes (they are not HTTP error codes, §5.7.B). */
export const JOB_ERROR_CODES = [
  'submission_unknown',
  'upstream_generation_failed',
  'upstream_task_expired',
  'local_deadline_exceeded',
  'asset_download_failed',
  'invalid_provider_response',
] as const;

export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

export type JobOrigin = 'api' | 'admin_test';

/* ------------------------------------------------------------------ *
 * Callers
 * ------------------------------------------------------------------ */

/**
 * Who is calling (§5.2). `isAdmin` comes only from the owner row's `role`;
 * `isUnscoped` only feeds the tier gate. Never derive one from the other.
 */
export interface MediaCaller {
  /** `pass`: a capability pass (spec CA 5.9): a key's own rights, narrowed to a few endpoints. */
  via: 'key' | 'session' | 'pass';
  /** Key: the owner account (`null` for a system-level key). Session: the account. */
  userId: string | null;
  /** `null` for a session call (a human is acting). */
  apiKeyId: string | null;
  /** `null` = not tier-limited (admin or system-level key). */
  tier: UserTier | null;
  isAdmin: boolean;
  isUnscoped: boolean;
  /** Scope key of the in-process counters: `user:<id>` or `key:<id>`. */
  key: string;
  /** The capabilities a pass names; present exactly when `via` is `pass`. */
  passCaps?: readonly CapabilityId[];
}

/* ------------------------------------------------------------------ *
 * Database rows (snake_case, exactly as the columns are named)
 * ------------------------------------------------------------------ */

export type KeyStrategyName = 'failover' | 'round-robin' | 'random';

export type CapabilityCredentialHealth =
  | 'unknown'
  | 'ok'
  | 'rate_limited'
  | 'invalid'
  | 'exhausted'
  | 'error';

export interface CapabilityRow {
  id: CapabilityId;
  enabled: number;
  default_daily_limit: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface CapabilityProviderRow {
  id: string;
  capability_id: CapabilityId;
  preset: string;
  name: string;
  base_url: string;
  params_json: string;
  enabled: number;
  position: number;
  timeout_ms: number;
  key_strategy: KeyStrategyName;
  key_max_attempts: number;
  key_cursor: number;
  last_test_outcome: ProbeOutcome | null;
  last_test_at: number | null;
  last_test_latency_ms: number | null;
  last_test_reason: string | null;
  last_live_ok: number | null;
  last_live_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface CapabilityCredentialRow {
  id: string;
  provider_id: string;
  label: string;
  key_enc: string;
  key_hint: string;
  key_fingerprint: string;
  enabled: number;
  position: number;
  health: CapabilityCredentialHealth;
  consecutive_failures: number;
  cooldown_until: number | null;
  last_status: number | null;
  last_error: string | null;
  last_checked_at: number | null;
  last_check_latency_ms: number | null;
  last_check_outcome: ProbeOutcome | null;
  last_used_at: number | null;
  last_success_at: number | null;
  last_failure_at: number | null;
  success_count: number;
  failure_count: number;
  note: string | null;
  expires_at: number | null;
  rpm_limit: number | null;
  created_at: number;
  updated_at: number;
}

export interface MediaAssetRow {
  id: string;
  kind: AssetKind;
  mime: string;
  bytes: number;
  sha256: string;
  storage_path: string;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  title: string | null;
  origin: AssetOrigin;
  capability_id: string | null;
  provider_id: string | null;
  job_id: string | null;
  user_id: string | null;
  owner_api_key_id: string | null;
  attribution_json: string | null;
  expires_at: number | null;
  deleted_at: number | null;
  created_at: number;
}

export interface MediaJobRow {
  id: string;
  capability_id: string;
  provider_id: string;
  credential_id: string | null;
  user_id: string | null;
  api_key_id: string | null;
  status: JobStatus;
  phase: JobPhase | null;
  upstream_task_id: string | null;
  model: string | null;
  params_json: string;
  attempts: number;
  poll_count: number;
  next_poll_at: number | null;
  last_polled_at: number | null;
  deadline_at: number;
  asset_id: string | null;
  error_code: JobErrorCode | null;
  error_message: string | null;
  origin: JobOrigin;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

/** Attribution a search result carries; all three upstreams require it by ToS. */
export interface Attribution {
  source: string;
  text: string;
  url: string;
}

/* ------------------------------------------------------------------ *
 * Presets (§5.6): one declaration per supported upstream product
 * ------------------------------------------------------------------ */

/** How an upstream expects its key; the adapters and the probes share one builder. */
export type AuthStyle = 'bearer' | 'client-id' | 'bare' | 'token' | 'x-api-key';

/** One field of a preset's parameter form; the console renders the form from these. */
export interface ParamField {
  name: string;
  kind: 'text' | 'choice';
  /** i18n key suffix under `capability.param.*`. */
  labelKey: string;
  required: boolean;
  default?: string;
  choices?: readonly string[];
  /** Source of a RegExp the value must match (text fields). */
  pattern?: string;
  /** The field is required only while another field of the same form holds this value. */
  requiredWhen?: { field: string; equals: string };
}

/** A recipe that proves a key with one cheap HTTP request (§4.8). */
export interface HttpProbeRecipe {
  kind: 'http';
  method: 'GET' | 'POST';
  /** Relative to the upstream's `base_url`. */
  path: string;
  query?: Readonly<Record<string, string | number>>;
  /** Serialised JSON body (POST only). */
  body?: string;
  /** Statuses besides 2xx that mean "the key was accepted" (ARK: 400 / 422). */
  extraOkStatuses?: readonly number[];
  /** Per-status overrides of the generic mapping (Unsplash 403, ARK 403). */
  statusOutcomes?: Readonly<Record<number, ProbeOutcome>>;
}

/** The billed recipe: really synthesise one character (volcano-tts). */
export interface SynthesisProbeRecipe {
  kind: 'synthesis';
}

export type ProbeRecipe = HttpProbeRecipe | SynthesisProbeRecipe;

export interface ProviderPreset {
  id: string;
  capabilityId: CapabilityId;
  /** i18n key suffix under `capability.preset.*` (label and description). */
  labelKey: string;
  defaultBaseUrl: string;
  authStyle: AuthStyle;
  verifyLevel: VerifyLevel;
  probe: ProbeRecipe;
  params: readonly ParamField[];
  /** Hosts `ingest` may fetch from: exact host or a dot-prefixed subdomain (§5.8.1). */
  assetHostSuffixes: readonly string[];
  /** Only Unsplash: path of its ToS download ping, matched before credentials leave (RV-1). */
  downloadLocationPath?: string;
  docsUrl: string;
}

/* ------------------------------------------------------------------ *
 * Error codes (§7.5): only ever added to, a rename is a breaking change
 * ------------------------------------------------------------------ */

export const MEDIA_ERROR_CODES = [
  'invalid_request',
  'text_too_long',
  'invalid_cursor',
  'no_credential',
  'confirm_required',
  'authentication_error',
  'capability_disabled',
  'tier_denied',
  'not_found',
  'job_already_finished',
  'scope_changed',
  'conflict',
  'request_too_large',
  'asset_too_large',
  'storage_quota_exceeded',
  'unsupported_media',
  'content_rejected',
  'quota_exceeded',
  'too_many_inflight',
  'too_many_jobs',
  'upstream_rate_limited',
  'probe_throttled',
  'upstream_unavailable',
  'invalid_provider_response',
  'capability_not_configured',
  'capability_unavailable',
  'egress_unavailable',
  'upstream_timeout',
] as const;

export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[number];

/**
 * Every code a failed media call can carry on the wire: the request-level code of the error
 * envelope, or the task-level code of a job a polling read reports (`job.error.code`).
 *
 * They are one space for a client: a 502 `upstream_unavailable` and a failed job's
 * `submission_unknown` both mean "this call did not produce a picture", and both arrive inside a
 * tool result. Keeping them apart is how a task-level failure managed to be invisible to the
 * Agent layer (no code, therefore no hint). `invalid_provider_response` is in both lists.
 */
export type MediaFailureCode = MediaErrorCode | JobErrorCode;
