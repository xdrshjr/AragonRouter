/**
 * Runtime environment resolution.
 *
 * Every secret is read lazily (per call) rather than at module scope so that:
 *  - `next build` never needs real credentials;
 *  - tests can stub `process.env` per test case.
 */

import { normalizeGatewayOrigin } from '@/shared/gateway-origin/pure';

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

function readRaw(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** 32+ character HMAC secret for the admin session cookie. */
export function getSessionSecret(): string {
  const secret = readRaw('SESSION_SECRET');
  if (!secret) {
    throw new ConfigurationError(
      'SESSION_SECRET is not set. Add a random value of at least 32 characters to .env.local (see .env.example).',
    );
  }
  if (secret.length < 32) {
    throw new ConfigurationError(
      `SESSION_SECRET must be at least 32 characters (got ${secret.length}). Generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    );
  }
  return secret;
}

/** 64 hex characters == 32 bytes for AES-256-GCM. */
export function getEncryptionKeyHex(): string {
  const key = readRaw('ENCRYPTION_KEY');
  if (!key) {
    throw new ConfigurationError(
      'ENCRYPTION_KEY is not set. Add 64 hex characters (32 bytes) to .env.local. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new ConfigurationError(
      'ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  return key.toLowerCase();
}

/** Admin console password (plain comparison, constant time). */
export function getAdminPassword(): string {
  const password = readRaw('ADMIN_PASSWORD');
  if (!password) {
    throw new ConfigurationError(
      'ADMIN_PASSWORD is not set. Add the admin console password to .env.local (see .env.example).',
    );
  }
  return password;
}

/**
 * The deployment's public origin, when the operator had to state it explicitly.
 *
 * It is only needed when the address users browse to differs from the request `Host`
 * (CDN, several proxy layers, a tunnel). Unlike the secrets above this accessor never
 * throws: its value is read while a page renders, and blanking the console over a typo
 * in an *optional* variable is a worse outcome than falling back to the forwarded
 * headers. Invalid values answer `null`, which the caller treats as "not configured".
 *
 * @returns The normalized origin (e.g. `https://router.example.com`), or `null`.
 */
export function getPublicBaseUrl(): string | null {
  return normalizeGatewayOrigin(readRaw('PUBLIC_BASE_URL'));
}

export const DEFAULT_DATABASE_PATH = './data/aragon.db';

/** SQLite file location; `:memory:` is passed through untouched. */
export function getDatabasePath(): string {
  return readRaw('DATABASE_PATH') ?? DEFAULT_DATABASE_PATH;
}

/** Cookie `Secure` flag is opt-in so that plain-HTTP local development works. */
export function isCookieSecureEnabled(): boolean {
  const raw = readRaw('COOKIE_SECURE');
  return raw === '1' || raw === 'true';
}

export function getAnthropicDefaultVersion(): string {
  return '2023-06-01';
}

/** Hard cap for a single relay call (streaming included). */
export function getRelayTimeoutMs(): number {
  const raw = readRaw('RELAY_TIMEOUT_MS');
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 600_000;
}

export function getProviderTestTimeoutMs(): number {
  return 5_000;
}

/**
 * `CREDENTIAL_PATROL=off` keeps the background key check from starting (an operator can
 * still run it by hand from the console). Anything else, or nothing, means `on`; the
 * check itself is opt-in per provider, so `on` alone sends no traffic upstream.
 */
export function getCredentialPatrolMode(): 'on' | 'off' {
  return readRaw('CREDENTIAL_PATROL')?.toLowerCase() === 'off' ? 'off' : 'on';
}

/**
 * `POOL_ALERTS=off` switches the pool-level alert evaluation (and so the webhook) off
 * entirely. Anything else, or nothing, means `on`; with no webhook configured `on` does
 * no work at all.
 */
export function getPoolAlertsMode(): 'on' | 'off' {
  return readRaw('POOL_ALERTS')?.toLowerCase() === 'off' ? 'off' : 'on';
}

/**
 * `ALERT_WEBHOOK_ALLOW_PRIVATE=1` lets the alert webhook target `http:` and addresses
 * inside your own network (loopback, RFC 1918, 100.64/10, fc00::/7). Link-local and
 * cloud-metadata addresses (169.254/16, fe80::/10) stay refused whatever this says.
 */
export function isWebhookPrivateAllowed(): boolean {
  const raw = readRaw('ALERT_WEBHOOK_ALLOW_PRIVATE')?.toLowerCase();
  return raw === '1' || raw === 'true';
}

/**
 * Upper bound for an inbound client request body.
 *
 * Any holder of an `ar-...` key can POST to the relay, so an unbounded read would
 * let a single client exhaust the server's memory. Anthropic/OpenAI chat payloads
 * are far below this (a 128k-token prompt is ~1 MiB of UTF-8).
 */
export const DEFAULT_MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024;

export function getMaxRequestBodyBytes(): number {
  const raw = readRaw('MAX_REQUEST_BODY_BYTES');
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_REQUEST_BODY_BYTES;
}

/**
 * Upper bound (bytes) for a *non-streaming* upstream response that the relay holds
 * in memory to extract token usage. Larger bodies are passed through as a stream
 * instead of being buffered (see `relay`).
 */
export const DEFAULT_MAX_BUFFERED_RESPONSE_BYTES = 64 * 1024 * 1024;

export function getMaxBufferedResponseBytes(): number {
  const raw = readRaw('MAX_BUFFERED_RESPONSE_BYTES');
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_BUFFERED_RESPONSE_BYTES;
}

export const DEFAULT_MAX_UPSTREAM_ATTEMPTS = 8;

/**
 * Upstream calls one client request may make across its route targets and the
 * credentials inside each provider's pool (1-32). Bounds the multiplication of
 * `maxAttempts x keyMaxAttempts`.
 */
export function getMaxUpstreamAttempts(): number {
  const raw = readRaw('RELAY_MAX_UPSTREAM_ATTEMPTS');
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_UPSTREAM_ATTEMPTS;
  return Math.min(32, Math.max(1, parsed));
}

export const DEFAULT_ATTEMPT_HEADERS_TIMEOUT_MS = 60_000;

/**
 * How long a non-final credential attempt may wait for response headers before the
 * gateway moves on to the next credential. The final attempt keeps the full
 * `RELAY_TIMEOUT_MS`.
 */
export function getAttemptHeadersTimeoutMs(): number {
  const raw = readRaw('RELAY_ATTEMPT_HEADERS_TIMEOUT_MS');
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ATTEMPT_HEADERS_TIMEOUT_MS;
}

/* ------------------------------------------------------------------ *
 * C-EGRESS: the airport node pool.
 *
 * One accessor per documented variable (README §14 / `.env.example`), so the three
 * places cannot drift: a typo in `.env.local` is clamped here instead of producing an
 * unbounded patrol budget or an impossible lane count.
 * ------------------------------------------------------------------ */

/** A finite integer inside `[min, max]`, else `fallback`. */
function readBoundedInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = readRaw(name);
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readToggle(name: string, fallback: 'on' | 'off'): 'on' | 'off' {
  const raw = readRaw(name)?.toLowerCase();
  if (raw === 'off') return 'off';
  if (raw === 'on') return 'on';
  return fallback;
}

/** `node:path`, loaded lazily so this module stays importable from the Edge bundle. */
function nodePath(): typeof import('node:path') {
  const runtime = process as NodeJS.Process & {
    getBuiltinModule?: (id: string) => unknown;
  };
  const loaded = runtime.getBuiltinModule?.('node:path');
  if (!loaded) {
    throw new ConfigurationError(
      'node:path is unavailable in this runtime, so AIRPORT_CORE_WORK_DIR cannot be resolved.',
    );
  }
  return loaded as typeof import('node:path');
}

/** `AGENT_LAYER=off` disables every agent augmentation (read per call, so it is a kill switch). */
export function getAgentLayerMode(): 'on' | 'off' {
  return readToggle('AGENT_LAYER', 'on');
}

/** `AGENT_JOBS=off` keeps this host from starting the agent maintenance scheduler. */
export function getAgentJobsMode(): 'on' | 'off' {
  return readToggle('AGENT_JOBS', 'on');
}

/** `BILLING_JOBS=off` keeps this host from starting the billing maintenance beat. */
export function getBillingJobsMode(): 'on' | 'off' {
  return readToggle('BILLING_JOBS', 'on');
}

/** How many background reviews / learning jobs may run at once. */
export function getAgentQueueConcurrency(): number {
  return readBoundedInteger('AGENT_QUEUE_CONCURRENCY', 2, 1, 8);
}

/** `AIRPORT_SYNC_ENABLED=off` keeps the periodic subscription sync from running. */
export function getAirportSyncMode(): 'on' | 'off' {
  return readToggle('AIRPORT_SYNC_ENABLED', 'on');
}

/**
 * `AIRPORT_PATROL=off` skips the node health pass only.
 *
 * It is deliberately *not* part of `shouldStartPatrol()`'s conjunction: an operator who
 * silences the node patrol must keep the credential patrol and the pool alerts running.
 */
export function getAirportPatrolMode(): 'on' | 'off' {
  return readToggle('AIRPORT_PATROL', 'on');
}

export const DEFAULT_AIRPORT_PATROL_BATCH = 12;

/** Nodes one heartbeat may probe (1-50); the default keeps the traffic harmless. */
export function getAirportPatrolBatch(): number {
  return readBoundedInteger('AIRPORT_PATROL_BATCH', DEFAULT_AIRPORT_PATROL_BATCH, 1, 50);
}

export const DEFAULT_AIRPORT_PATROL_CONCURRENCY = 4;

/** Probes in flight at once (1-16). */
export function getAirportPatrolConcurrency(): number {
  return readBoundedInteger(
    'AIRPORT_PATROL_CONCURRENCY',
    DEFAULT_AIRPORT_PATROL_CONCURRENCY,
    1,
    16,
  );
}

export const DEFAULT_AIRPORT_PATROL_BUDGET_MS = 25_000;

/** Wall-clock budget of one health pass; must stay well inside the 60 s heartbeat. */
export function getAirportPatrolBudgetMs(): number {
  return readBoundedInteger(
    'AIRPORT_PATROL_BUDGET_MS',
    DEFAULT_AIRPORT_PATROL_BUDGET_MS,
    1_000,
    120_000,
  );
}

/** Reachable with no body from most networks; also the target of the core's `delay` probe. */
export const DEFAULT_AIRPORT_PROBE_URL = 'https://www.gstatic.com/generate_204';

/**
 * URL one probe requests. Only `http(s)` is accepted: the value ends up in a request, and a
 * `file:`/`data:` value would turn the health check into a local file reader.
 */
export function getAirportProbeUrl(): string {
  const raw = readRaw('AIRPORT_PROBE_URL') ?? DEFAULT_AIRPORT_PROBE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigurationError(
      `AIRPORT_PROBE_URL must be an absolute http(s) URL (got ${JSON.stringify(raw)}).`,
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ConfigurationError(
      `AIRPORT_PROBE_URL must use http or https (got ${parsed.protocol}).`,
    );
  }
  return parsed.toString();
}

export const DEFAULT_AIRPORT_PROBE_TIMEOUT_MS = 8_000;

/** One probe's deadline (500 ms - 60 s). */
export function getAirportProbeTimeoutMs(): number {
  return readBoundedInteger(
    'AIRPORT_PROBE_TIMEOUT_MS',
    DEFAULT_AIRPORT_PROBE_TIMEOUT_MS,
    500,
    60_000,
  );
}

export const DEFAULT_AIRPORT_SLOW_MS = 1_500;

/** A successful probe slower than this marks the node `degraded` instead of `ok`. */
export function getAirportSlowMs(): number {
  return readBoundedInteger('AIRPORT_SLOW_MS', DEFAULT_AIRPORT_SLOW_MS, 100, 60_000);
}

export const DEFAULT_AIRPORT_SYNC_TIMEOUT_MS = 15_000;

/** Deadline of one subscription fetch (1 s - 5 min). */
export function getAirportSyncTimeoutMs(): number {
  return readBoundedInteger('AIRPORT_SYNC_TIMEOUT_MS', DEFAULT_AIRPORT_SYNC_TIMEOUT_MS, 1_000, 300_000);
}

export const DEFAULT_AIRPORT_SUBSCRIPTION_MAX_BYTES = 2 * 1024 * 1024;

/** Hard cap on a subscription body; read incrementally, so an endless feed cannot grow. */
export function getAirportSubscriptionMaxBytes(): number {
  return readBoundedInteger(
    'AIRPORT_SUBSCRIPTION_MAX_BYTES',
    DEFAULT_AIRPORT_SUBSCRIPTION_MAX_BYTES,
    1_024,
    64 * 1024 * 1024,
  );
}

/** `AIRPORT_ALLOW_PRIVATE=1` lets subscriptions and nodes point inside your own network. */
export function isAirportPrivateAllowed(): boolean {
  const raw = readRaw('AIRPORT_ALLOW_PRIVATE')?.toLowerCase();
  return raw === '1' || raw === 'true';
}

export const DEFAULT_AIRPORT_MAX_NODE_ATTEMPTS = 2;

/** Nodes one logical upstream call may try (1-4); it multiplies the attempt budget. */
export function getAirportMaxNodeAttempts(): number {
  return readBoundedInteger('AIRPORT_MAX_NODE_ATTEMPTS', DEFAULT_AIRPORT_MAX_NODE_ATTEMPTS, 1, 4);
}

/** `AIRPORT_CORE=none` (default) means only the built-in dialer is available. */
export function getEgressCoreMode(): 'none' | 'mihomo' {
  return readRaw('AIRPORT_CORE')?.toLowerCase() === 'mihomo' ? 'mihomo' : 'none';
}

/** Explicit mihomo executable; an empty value means "look it up on PATH". */
export function getEgressCoreBin(): string {
  return readRaw('AIRPORT_CORE_BIN') ?? '';
}

export const DEFAULT_AIRPORT_CORE_DIR_NAME = 'egress';

/**
 * Working directory of the core (config, cache). A relative value is resolved against the
 * process cwd, the same way `resolveDatabaseFile` treats `DATABASE_PATH`.
 */
export function getEgressCoreWorkDir(): string {
  const paths = nodePath();
  const raw = readRaw('AIRPORT_CORE_WORK_DIR');
  if (raw) return paths.isAbsolute(raw) ? raw : paths.resolve(process.cwd(), raw);
  const database = getDatabasePath();
  const inMemory = database === ':memory:' || database.startsWith('file:');
  const base = inMemory ? process.cwd() : database;
  const besideDatabase = paths.dirname(paths.resolve(process.cwd(), base));
  return paths.join(besideDatabase, DEFAULT_AIRPORT_CORE_DIR_NAME);
}

export const DEFAULT_AIRPORT_CORE_API_PORT = 19_090;

/** Clash API port, bound to 127.0.0.1; the lane listeners follow it (port+1 .. port+lanes). */
export function getEgressCoreApiPort(): number {
  return readBoundedInteger('AIRPORT_CORE_API_PORT', DEFAULT_AIRPORT_CORE_API_PORT, 1_024, 65_000);
}

export const DEFAULT_AIRPORT_CORE_LANES = 4;

/** Concurrent egress lanes of the core (1-8): also the concurrency limit of distinct nodes. */
export function getEgressCoreLanes(): number {
  return readBoundedInteger('AIRPORT_CORE_LANES', DEFAULT_AIRPORT_CORE_LANES, 1, 8);
}

/** `AIRPORT_PRUNE_MISSING=delete` removes vanished nodes instead of marking them. */
export function getAirportPruneMode(): 'mark' | 'delete' {
  return readRaw('AIRPORT_PRUNE_MISSING')?.toLowerCase() === 'delete' ? 'delete' : 'mark';
}

/* ------------------------------------------------------------------ *
 * C-PROBE-INFERENCE: the real-call leg of a credential probe.
 *
 * All five names below are environment variables, unlike the `PROBE_*` constants in
 * `provider-credentials/validation.ts` (`PROBE_BATCH_IDS_MAX`, `PROBE_CONCURRENCY_*`),
 * which are module constants and can never be set from a `.env` file.
 * ------------------------------------------------------------------ */

/**
 * `CREDENTIAL_PROBE_INFERENCE=off` puts the probe back to "connectivity only": one
 * `GET /v1/models` per key and nothing else. Anything else, or nothing, means `on`.
 *
 * This is the whole rollback story of the two-leg probe - no migration, no schema change.
 */
export function getCredentialProbeInferenceMode(): 'on' | 'off' {
  return readToggle('CREDENTIAL_PROBE_INFERENCE', 'on');
}

/**
 * `CREDENTIAL_PATROL_INFERENCE=off` keeps the *background* patrol on connectivity only,
 * which is how an operator buys back patrol coverage (a two-leg probe is ~4x slower per
 * key). The master switch wins: with it off the patrol is off too.
 */
export function getCredentialPatrolInferenceMode(): 'on' | 'off' {
  if (getCredentialProbeInferenceMode() === 'off') return 'off';
  return readToggle('CREDENTIAL_PATROL_INFERENCE', 'on');
}

export const DEFAULT_PROBE_INFERENCE_TIMEOUT_MS = 15_000;

/**
 * Total wall-clock budget of the real-call leg, shared by every `POST` it sends (1-60 s).
 *
 * It is *one* deadline for the whole leg, not a per-call timeout: with three calls allowed
 * a per-call value would multiply the cost of a slow provider by three (`spec.md` §3.3.5).
 */
export function getProbeInferenceTimeoutMs(): number {
  return readBoundedInteger(
    'PROBE_INFERENCE_TIMEOUT_MS',
    DEFAULT_PROBE_INFERENCE_TIMEOUT_MS,
    1_000,
    60_000,
  );
}

export const DEFAULT_PROBE_MODEL_ANTHROPIC = 'claude-3-5-haiku-latest';
export const DEFAULT_PROBE_MODEL_OPENAI = 'gpt-4o-mini';

/**
 * Mirrors `MODEL_ID_MAX_LENGTH` (200) from `model-catalog.ts`; that module pulls
 * `node:sqlite`, and this one must stay importable from anywhere.
 */
const PROBE_MODEL_ID_MAX_LENGTH = 200;

/**
 * The model a probe falls back to when the provider listed none of its own family;
 * `''`/nonsense/over-long values fall back to the built-in default.
 */
export function getProbeDefaultModel(protocol: 'anthropic' | 'openai'): string {
  const fallback =
    protocol === 'anthropic' ? DEFAULT_PROBE_MODEL_ANTHROPIC : DEFAULT_PROBE_MODEL_OPENAI;
  const raw = readRaw(protocol === 'anthropic' ? 'PROBE_MODEL_ANTHROPIC' : 'PROBE_MODEL_OPENAI');
  if (!raw || raw.length > PROBE_MODEL_ID_MAX_LENGTH) return fallback;
  return raw;
}

/* ------------------------------------------------------------------ *
 * AI media capability plane (spec appendix C): seventeen variables, every one optional.
 *
 * One accessor per variable and each clamps to its documented range, so a typo in
 * `.env.local` degrades to the default instead of an unbounded disk or an impossible
 * concurrency limit. The numeric defaults are exported for the tests and the docs.
 * ------------------------------------------------------------------ */

export const DEFAULT_MEDIA_ASSETS_DIR = './data/media';
export const DEFAULT_MEDIA_ASSET_MAX_BYTES_MB = 256;
export const DEFAULT_MEDIA_USER_STORAGE_MB = 2048;
export const DEFAULT_MEDIA_ASSET_RETENTION_DAYS = 30;
export const DEFAULT_MEDIA_AUDIO_RETENTION_DAYS = 7;
export const DEFAULT_MEDIA_PURGE_GRACE_DAYS = 7;
export const DEFAULT_MEDIA_JOB_RETENTION_DAYS = 30;
export const DEFAULT_MEDIA_MAX_PROVIDER_ATTEMPTS = 3;
export const DEFAULT_MEDIA_MAX_INFLIGHT_PER_CALLER = 2;
export const DEFAULT_MEDIA_MAX_LIVE_JOBS_PER_CALLER = 3;
export const DEFAULT_MEDIA_TTS_MAX_CHARS = 1000;
export const DEFAULT_MEDIA_JOB_POLL_INTERVAL_MS = 2000;
export const DEFAULT_MEDIA_VIDEO_TIMEOUT_MINUTES = 15;
export const DEFAULT_MEDIA_REQUEST_MAX_BYTES_MB = 8;
export const DEFAULT_MEDIA_PROBE_THROTTLE_MS = 5000;

const BYTES_PER_MEGABYTE = 1024 * 1024;

/** Root directory of the content-addressed asset store; relative values resolve at use. */
export function getMediaAssetsDir(): string {
  return readRaw('MEDIA_ASSETS_DIR') ?? DEFAULT_MEDIA_ASSETS_DIR;
}

/** Largest single artifact the gateway will store, in bytes (1-2048 MiB). */
export function getMediaAssetMaxBytes(): number {
  return (
    readBoundedInteger('MEDIA_ASSET_MAX_BYTES_MB', DEFAULT_MEDIA_ASSET_MAX_BYTES_MB, 1, 2048) *
    BYTES_PER_MEGABYTE
  );
}

/** Per-account cumulative storage cap in bytes; `0` means unlimited (admins are exempt). */
export function getMediaUserStorageBytes(): number {
  return (
    readBoundedInteger('MEDIA_USER_STORAGE_MB', DEFAULT_MEDIA_USER_STORAGE_MB, 0, 1_048_576) *
    BYTES_PER_MEGABYTE
  );
}

/** Image / video retention in days; `0` keeps them forever. */
export function getMediaAssetRetentionDays(): number {
  return readBoundedInteger(
    'MEDIA_ASSET_RETENTION_DAYS',
    DEFAULT_MEDIA_ASSET_RETENTION_DAYS,
    0,
    3650,
  );
}

/** Audio retention in days; `0` keeps it forever. */
export function getMediaAudioRetentionDays(): number {
  return readBoundedInteger(
    'MEDIA_AUDIO_RETENTION_DAYS',
    DEFAULT_MEDIA_AUDIO_RETENTION_DAYS,
    0,
    3650,
  );
}

/**
 * Buffer between a retention-expired asset's soft delete and the removal of its row and file.
 * An explicit delete does not wait for it: the file goes at once unless another row needs it.
 */
export function getMediaPurgeGraceDays(): number {
  return readBoundedInteger('MEDIA_PURGE_GRACE_DAYS', DEFAULT_MEDIA_PURGE_GRACE_DAYS, 0, 365);
}

/** How long a finished job row is kept before the hourly prune deletes it. */
export function getMediaJobRetentionDays(): number {
  return readBoundedInteger('MEDIA_JOB_RETENTION_DAYS', DEFAULT_MEDIA_JOB_RETENTION_DAYS, 1, 3650);
}

/** Upstream instances one request may try (1-6). */
export function getMediaMaxProviderAttempts(): number {
  return readBoundedInteger(
    'MEDIA_MAX_PROVIDER_ATTEMPTS',
    DEFAULT_MEDIA_MAX_PROVIDER_ATTEMPTS,
    1,
    6,
  );
}

/** Concurrent in-flight image / speech calls per caller (1-10). */
export function getMediaMaxInflightPerCaller(): number {
  return readBoundedInteger(
    'MEDIA_MAX_INFLIGHT_PER_CALLER',
    DEFAULT_MEDIA_MAX_INFLIGHT_PER_CALLER,
    1,
    10,
  );
}

/** Active (queued / running / being submitted) video jobs per caller (1-20). */
export function getMediaMaxLiveJobsPerCaller(): number {
  return readBoundedInteger(
    'MEDIA_MAX_LIVE_JOBS_PER_CALLER',
    DEFAULT_MEDIA_MAX_LIVE_JOBS_PER_CALLER,
    1,
    20,
  );
}

/** Longest text one speech call may synthesise (50-10000 characters). */
export function getMediaTtsMaxChars(): number {
  return readBoundedInteger('MEDIA_TTS_MAX_CHARS', DEFAULT_MEDIA_TTS_MAX_CHARS, 50, 10_000);
}

/** Scheduler heartbeat while jobs are active (500-30000 ms). */
export function getMediaJobPollIntervalMs(): number {
  return readBoundedInteger(
    'MEDIA_JOB_POLL_INTERVAL_MS',
    DEFAULT_MEDIA_JOB_POLL_INTERVAL_MS,
    500,
    30_000,
  );
}

/** Local deadline of a video job, in ms (1-120 minutes). */
export function getMediaVideoTimeoutMs(): number {
  return (
    readBoundedInteger(
      'MEDIA_VIDEO_TIMEOUT_MINUTES',
      DEFAULT_MEDIA_VIDEO_TIMEOUT_MINUTES,
      1,
      120,
    ) *
    60_000
  );
}

/** Body cap of a media POST, in bytes (1-32 MiB); it also bounds data-URI reference images. */
export function getMediaRequestMaxBytes(): number {
  return (
    readBoundedInteger('MEDIA_REQUEST_MAX_BYTES_MB', DEFAULT_MEDIA_REQUEST_MAX_BYTES_MB, 1, 32) *
    BYTES_PER_MEGABYTE
  );
}

/**
 * `MEDIA_ALLOW_PRIVATE_UPSTREAM=on` lets an upstream `base_url` and an artifact URL *an
 * upstream returned* point at loopback / plain http. It exists for local stubs only and
 * never relaxes the check on URLs a client submits.
 */
export function isMediaPrivateUpstreamAllowed(): boolean {
  return readToggle('MEDIA_ALLOW_PRIVATE_UPSTREAM', 'off') === 'on';
}

/** Minimum gap between two probes of the same credential (0-60000 ms). */
export function getMediaProbeThrottleMs(): number {
  return readBoundedInteger('MEDIA_PROBE_THROTTLE_MS', DEFAULT_MEDIA_PROBE_THROTTLE_MS, 0, 60_000);
}

/** `MEDIA_JOBS=off` keeps the job scheduler from starting (a standby host must set it). */
export function getMediaJobsMode(): 'on' | 'off' {
  return readToggle('MEDIA_JOBS', 'on');
}

/* ------------------------------------------------------------------ *
 * C-TRACE: request forensics (spec §6.4, RV-10).
 *
 * Seven variables, one accessor each, every value clamped here and nowhere else
 * (`CLAUDE.md` §五: validate external input once, at the boundary). A typo degrades to the
 * documented default with a single warning per process, instead of an unbounded column or a
 * capture mode that silently stops collecting evidence.
 * ------------------------------------------------------------------ */

/** Names already warned about, so an unusable `.env.local` does not print on every request. */
const warnedTraceVariables = new Set<string>();

function warnTraceOnce(name: string, raw: string | undefined, fallback: string): void {
  if (warnedTraceVariables.has(name)) return;
  warnedTraceVariables.add(name);
  console.warn(
    `[trace] ${name}=${JSON.stringify(raw ?? '')} is not usable; falling back to ${fallback}.`,
  );
}

export const DEFAULT_TRACE_RETENTION_DAYS = 7;
export const DEFAULT_TRACE_CAPTURE_MODE = 'full';
export const DEFAULT_TRACE_SAMPLE_PERCENT = 100;
export const DEFAULT_TRACE_BODY_MAX_BYTES = 65_536;
export const DEFAULT_TRACE_TOTAL_MAX_BYTES = 262_144;
export const DEFAULT_TRACE_INLINE_BODY_BYTES = 4_096;
export const DEFAULT_TRACE_MAX_SPANS = 200;

/**
 * How many days a trace and its evidence survive (1-365).
 *
 * Written into `request_traces.expires_at` at capture time, never evaluated at read time:
 * lowering this value must not resurrect a trace another beat already deleted.
 */
export function getTraceRetentionDays(): number {
  return readBoundedInteger('TRACE_RETENTION_DAYS', DEFAULT_TRACE_RETENTION_DAYS, 1, 365);
}

/**
 * `off` / `meta` / `full`. An unusable value falls back to `full` with one warning: silently
 * switching evidence collection off is the worse failure mode of the two.
 */
export function getTraceCaptureMode(): 'off' | 'meta' | 'full' {
  const raw = readRaw('TRACE_CAPTURE_MODE')?.toLowerCase();
  if (raw === 'off' || raw === 'meta' || raw === 'full') return raw;
  if (raw !== undefined) warnTraceOnce('TRACE_CAPTURE_MODE', raw, DEFAULT_TRACE_CAPTURE_MODE);
  return DEFAULT_TRACE_CAPTURE_MODE;
}

/** Integer percentage 0-100; `0` disables capture for every request (spec §5.3). */
export function getTraceSamplePercent(): number {
  return readBoundedInteger('TRACE_SAMPLE_PERCENT', DEFAULT_TRACE_SAMPLE_PERCENT, 0, 100);
}

/** Ceiling for one body after redaction; the tail is dropped and the row marked truncated. */
export function getTraceBodyMaxBytes(): number {
  return readBoundedInteger('TRACE_BODY_MAX_BYTES', DEFAULT_TRACE_BODY_MAX_BYTES, 4_096, 1_048_576);
}

/** Total body budget of one trace (RV-10 renamed it from the doubled `TRACE_TRACE_`). */
export function getTraceTotalMaxBytes(): number {
  return readBoundedInteger('TRACE_TOTAL_MAX_BYTES', DEFAULT_TRACE_TOTAL_MAX_BYTES, 65_536, 4_194_304);
}

/** Bodies over this size are gzipped before base64; `0` compresses everything. */
export function getTraceInlineBodyBytes(): number {
  return readBoundedInteger('TRACE_INLINE_BODY_BYTES', DEFAULT_TRACE_INLINE_BODY_BYTES, 0, 1_048_576);
}

/** Defensive ceiling on spans per trace, so a pathological retry chain cannot fill the table. */
export function getTraceMaxSpans(): number {
  return readBoundedInteger('TRACE_MAX_SPANS', DEFAULT_TRACE_MAX_SPANS, 20, 1_000);
}

/** Test hook: forget which variables already warned. */
export function resetTraceWarningsForTests(): void {
  warnedTraceVariables.clear();
}
