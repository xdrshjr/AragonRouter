/**
 * Console-side type declarations.
 *
 * The console deliberately does NOT import `src/lib/types.ts`: the two layers are
 * owned by different work packages and the UI must only depend on the published
 * `/api/admin/**` contract (C3-C8). The shapes below are a faithful transcription
 * of that contract, so a drift in the gateway is caught by the type definitions
 * here and by `tests/ui/*.test.ts`.
 */

/** C6: upstream protocol family. */
export type Protocol = 'anthropic' | 'openai';

export const PROTOCOLS: readonly Protocol[] = ['anthropic', 'openai'];

/** C5: a key as the API exposes it (never the plaintext, never the hash). */
export interface ApiKeyPublic {
  id: string;
  name: string;
  keyPrefix: string;
  /**
   * C-OWNERSHIP: account the key belongs to, `null` for a system-level key.
   *
   * Additive on purpose - every key that existed before the ownership migration has
   * no owner, which is exactly what "system level" means, so an older server that
   * never sends these two fields is still renderable.
   */
  ownerUserId: string | null;
  /** C-OWNERSHIP: username of the owner; `null` for system keys and deleted owners. */
  ownerUsername: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** C5: `POST /api/admin/keys` response - the plaintext key is shown exactly once. */
export interface ApiKeyCreated extends ApiKeyPublic {
  /** `ar-<32 hex>`; present only in the creation response. */
  key: string;
}

/** C6: `maskedKey` is always a redacted rendering. */
export interface ProviderPublic {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  enabled: boolean;
  /** Masked hint of the pool's first key; empty when the pool has none. */
  maskedKey: string;
  createdAt: string;
  /**
   * Credential-pool fields. Additive on purpose (like the ownership fields of a key): a
   * server that predates the pool never sends them, and every reader falls back through
   * `readPoolSummary` instead of assuming they exist.
   */
  keyStrategy?: KeyStrategy;
  keyMaxAttempts?: number;
  credentials?: CredentialSummary;
}

/** C6: `POST /api/admin/providers/[id]/test`. */
export interface ProviderTestResult {
  ok: boolean;
  message: string;
  /** Pool key that answered (or last failed); absent on a server without the pool. */
  credentialId?: string;
  attempts?: number;
}

/** C8: one proxied request row. */
export interface RequestLogPublic {
  id: string;
  createdAt: string;
  protocol: Protocol;
  path: string;
  model: string | null;
  upstream: string | null;
  status: number;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  apiKeyId: string | null;
  error: string | null;
  stream: boolean;
  /**
   * Credential-pool columns of the administrator log only. `credentialLabel` is `null`
   * while `credentialId` is set when the key was deleted afterwards. A member's own log
   * never carries these three fields.
   */
  credentialId?: string | null;
  credentialLabel?: string | null;
  credentialAttempts?: number | null;
}

/** C7: supported dashboard windows. */
export type StatsRange = '24h' | '7d' | '30d';

export const STATS_RANGES: readonly StatsRange[] = ['24h', '7d', '30d'];

export interface StatsTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Fraction between 0 and 1, already rounded to four decimals by the API. */
  errorRate: number;
  avgLatencyMs: number;
}

export interface StatsSeriesPoint {
  /** ISO-8601 UTC bucket start. */
  t: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  errors: number;
}

export interface StatsByModel {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface StatsByKey {
  apiKeyId: string | null;
  name: string;
  requests: number;
}

/** C7: `GET /api/admin/stats`. */
export interface StatsPayload {
  range: StatsRange;
  totals: StatsTotals;
  series: StatsSeriesPoint[];
  byModel: StatsByModel[];
  byKey: StatsByKey[];
}

/** C4: success envelope. */
export interface DataEnvelope<T> {
  data: T;
}

/** C4: failure envelope. */
export interface ErrorEnvelope {
  error: { message: string };
}

/** C4: list envelope; `nextCursor` is `<created_at>|<id>` for the logs endpoint. */
export interface ListEnvelope<T> {
  data: T[];
  nextCursor?: string | null;
}

/** Payload sent to `POST /api/admin/session` and `POST /api/admin/keys`. */
export interface PasswordPayload {
  password: string;
}

export interface KeyNamePayload {
  name: string;
}

/** Payload for `POST /api/admin/providers` (all fields required except `enabled`). */
export interface CreateProviderPayload {
  name: string;
  protocol: Protocol;
  baseUrl: string;
  /** Optional: further keys are added on the provider's Keys page. */
  apiKey?: string;
  enabled?: boolean;
}

/** Payload for `PATCH /api/admin/providers/[id]` - every field is optional. */
export interface UpdateProviderPayload {
  name?: string;
  protocol?: Protocol;
  baseUrl?: string;
  /** Omit to keep the stored credential untouched; only an empty pool accepts it. */
  apiKey?: string;
  enabled?: boolean;
  keyStrategy?: KeyStrategy;
  keyMaxAttempts?: number;
}

/** Client-side filters accepted by `GET /api/admin/logs` (C8). */
export interface LogFilters {
  /** Exact HTTP status code match; empty string means "any". */
  status: string;
  /** Exact model match; empty string means "any". */
  model: string;
}

/** UI-only: theme names persisted to localStorage. */
export type ThemeName = 'dark' | 'light';

/** UI-only: toast severity. */
export type ToastTone = 'success' | 'danger' | 'warning' | 'info';

/* -------------------------------------------------------------------------- */
/* C-AUTH-WIRE / C-USERS-WIRE / C-CAPTCHA - accounts and sessions              */
/* -------------------------------------------------------------------------- */

/** C-DTO: role of a database-backed account. */
export type UserRole = 'admin' | 'member';

export const USER_ROLES: readonly UserRole[] = ['admin', 'member'];

/** C-DTO: only `active` accounts may authenticate. */
export type UserStatus = 'active' | 'disabled';

export const USER_STATUSES: readonly UserStatus[] = ['active', 'disabled'];

/**
 * C-TIER: how much of the model catalog an account may use.
 *
 * Ordered low to high, and the order is what the authorization matrix renders as
 * columns: `basic`, `standard`, `premium`. `USER_TIERS` is the single list the console
 * iterates, so a column can never be forgotten in one screen and added in another
 * (mirrors `src/lib/types.ts`; the console keeps its own copy so it never imports the
 * gateway layer).
 */
export type UserTier = 'basic' | 'standard' | 'premium';

export const USER_TIERS: readonly UserTier[] = ['basic', 'standard', 'premium'];

/** C-TIER: the plan every new account starts with. */
export const DEFAULT_USER_TIER: UserTier = 'basic';

/**
 * C-CATALOG: one model of the catalog plus its three per-tier switches.
 *
 * `grants` always carries all three keys; a tier without a stored row is `true`
 * because a newly added model starts fully open (C-CATALOG).
 */
export interface ModelPublic {
  /** Catalog row id - what `PATCH /api/admin/models/[id]` addresses. */
  id: string;
  /** Upstream model name, the key the grant table and the relay use. */
  modelId: string;
  /** Provider label the entry was recorded with, or `null`. */
  provider: string | null;
  note: string | null;
  enabled: boolean;
  createdAt: string;
  grants: Record<UserTier, boolean>;
}

/** C-MODELS-WIRE: `GET /api/admin/models/grants` - the matrix read by tier. */
export type ModelGrants = Record<UserTier, string[]>;

/** C-MODELS-WIRE: `POST /api/admin/models` body. */
export interface CreateModelPayload {
  modelId: string;
  provider?: string;
  note?: string;
}

/** C-MODELS-WIRE: `PATCH /api/admin/models/[id]` body. */
export interface UpdateModelPayload {
  enabled: boolean;
}

/** C-MODELS-WIRE: `PUT /api/admin/models/[id]/grants` body. */
export interface ModelGrantChange {
  tier: UserTier;
  allowed: boolean;
}

/** C-MODELS-WIRE: `PUT /api/admin/models/[id]/grants` answer. */
export interface ModelGrantResult {
  modelId: string;
  tier: UserTier;
  allowed: boolean;
}

/** C-MODELS-WIRE: `POST /api/admin/models/sync` answer. */
export interface ModelSyncResult {
  added: number;
  updated: number;
  /** Names of the upstreams whose model list could not be read. */
  failedProviders: string[];
}

/**
 * C-DTO: every user field the API exposes.
 *
 * There is no password field in this shape and there never will be: the console
 * renders whatever `/api/auth/**` and `/api/admin/users/**` send, and the server
 * sends `UserPublic` only.
 */
export interface UserPublic {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  status: UserStatus;
  /**
   * C-TIER: the plan the account's keys are held to.
   *
   * Rendered as the `Tier` column of the account table and settable in both account
   * dialogs. An administrator is unrestricted whatever this says, which is why the
   * table shows the plan for admins too (it is still stored, and demoting the account
   * must not silently drop it).
   */
  tier: UserTier;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

/** C-DTO: one device/session as listed on the user detail page. */
export interface UserSessionPublic {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  /** True for the session the requesting console is holding. */
  current: boolean;
}

/** C-DTO: `GET /api/admin/users/[id]` - the account plus its live sessions. */
export interface UserDetailPublic extends UserPublic {
  sessions: UserSessionPublic[];
}

/** C-SETTINGS-WIRE: the registration switch as the UI consumes it. */
export interface RegistrationSetting {
  enabled: boolean;
}

/** C-CAPTCHA: `GET /api/auth/captcha` - the challenge plus its rendered image. */
export interface CaptchaChallengePublic {
  challengeId: string;
  /** `data:image/svg+xml;base64,...` - safe to bind to `<img src>` as-is. */
  imageDataUrl: string;
  expiresAt: string;
}

/** C-AUTH-WIRE: `GET /api/auth/session` (a guest is 200 with `user: null`). */
export interface AuthStatePayload {
  user: UserPublic | null;
  registration: RegistrationSetting;
}

/** Which form the sign-in dialog is showing. */
export type AuthMode = 'login' | 'register';

/** C-AUTH-WIRE: `POST /api/auth/login` body (the captcha answer is mandatory). */
export interface LoginInput {
  username: string;
  password: string;
  challengeId: string;
  captchaAnswer: string;
}

/** C-AUTH-WIRE: `POST /api/auth/register` body (the role is always `member`). */
export interface RegisterInput {
  username: string;
  password: string;
  displayName?: string;
  challengeId: string;
  captchaAnswer: string;
}

/** C-AUTH-WIRE: `POST /api/auth/password` body. */
export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

/** C-USERS-WIRE: `POST /api/admin/users` body. */
export interface CreateUserPayload {
  username: string;
  password: string;
  role?: UserRole;
  displayName?: string;
  /**
   * C-USERS-TIER-WIRE: plan of the new account. Omitted = the server default
   * (`basic`); a value that is not a published plan is a 400.
   */
  tier?: UserTier;
}

/** C-USERS-WIRE: `PATCH /api/admin/users/[id]` body - every field is optional. */
export interface UpdateUserPayload {
  /** `null` clears the display name; omit to keep it. */
  displayName?: string | null;
  role?: UserRole;
  status?: UserStatus;
  /** C-USERS-TIER-WIRE: omit to keep the current plan (`null` is refused with a 400). */
  tier?: UserTier;
}

/** C-USERS-WIRE: query parameters of `GET /api/admin/users`. Empty string = "any". */
export interface ListUsersInput {
  limit?: number;
  cursor?: string | null;
  search?: string;
  role?: UserRole | '';
  status?: UserStatus | '';
  /** C-TIER: additive filter; empty string means "every plan". */
  tier?: UserTier | '';
}

/** C-USERS-WIRE: one keyset page of accounts. */
export interface UsersPage {
  data: UserPublic[];
  nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/* C-ME-API - member self-service mirrors                                      */
/* -------------------------------------------------------------------------- */

/**
 * C-ME-API: one row of `GET /api/me/models` - the models the caller's plan unlocks.
 *
 * Deliberately narrower than {@link ModelPublic}: the self-service answer is a *view*
 * of the catalog for one account, so it carries no row id, no `enabled` flag and no
 * grant matrix. `modelId` is the name a client sends to `/api/v1/**`; the three other
 * fields are optional presentation metadata and are `null` when the catalog has none.
 */
export interface MyModelPublic {
  /** Upstream model name - the only field a client needs. Never blank. */
  modelId: string;
  /** Friendly label chosen by an administrator, or `null` to fall back to `modelId`. */
  displayName: string | null;
  /** Provider label the catalog recorded, or `null` when unknown. */
  provider: string | null;
  /** Free-form operator note, or `null`. */
  note: string | null;
  /**
   * C-ME-MODELS: `route` for a virtual model the gateway serves from its own pool,
   * `upstream` for a plain catalog entry.
   *
   * Optional because an older server simply omits it, and then it *means* `upstream` -
   * the meaning of a missing field is the pre-routing behaviour. A route row also
   * carries `provider: 'route'`, so the badge survives even when the field is absent
   * and the two signals can be cross-checked.
   */
  kind?: MyModelKind;
}

/** C-ME-MODELS: how a row of the member model list is served. */
export type MyModelKind = 'route' | 'upstream';

/** C-ME-MODELS: the `provider` label every route-backed catalog row carries. */
export const ROUTE_CATALOG_PROVIDER = 'route';

/**
 * C-ME-API: query of `GET /api/me/logs`, typed the way the console passes it.
 *
 * Numbers stay numbers here (the admin logs filter keeps them as strings because they
 * come straight from `<input>`s); the client normalises them once, in
 * `buildMyLogsQuery`, before they reach the URL. Normalisation is the whole point of
 * the type being distinct from `LogsQueryInput`:
 *
 *  - a field that is absent, `null`, empty or meaningless is **left out of the URL**, so
 *    the server's own default applies (`limit` 50) instead of a filter the operator
 *    never asked for;
 *  - `limit` is clamped into `1..200` (the endpoint's ceiling);
 *  - `status` must be an integer in `0..999` - the range the endpoint's own parser
 *    accepts - to be sent;
 *  - `model` is trimmed and stripped of control characters, and is **not** truncated:
 *    the endpoint owns the 200-character budget and answers a readable 400 above it.
 */
export interface MyLogsQuery {
  /** Page size; omitted or non-positive means "server default" (50), capped at 200. */
  limit?: number;
  /** Opaque keyset cursor from the previous page (`<created_at>|<id>`). */
  cursor?: string | null;
  /** Exact HTTP status code filter; a non-integer or anything outside 0..999 is dropped. */
  status?: number | null;
  /** Model filter (the endpoint matches it against the stored name); blank is dropped. */
  model?: string | null;
}

/* -------------------------------------------------------------------------- */
/* C-ROUTE-CORE / C-ADMIN-ROUTE-API - model routes ("virtual models")           */
/*                                                                             */
/* A route is the one model name a client sees; behind it sits a pool of        */
/* upstream targets. These shapes are a transcription of the published admin    */
/* contract and of the kernel constants it enforces, kept in this file because   */
/* the console never imports `src/lib` (see the module docstring above).        */
/* -------------------------------------------------------------------------- */

/** C-ROUTE-CORE: how a route spreads a request over its usable targets. */
export type RoutingStrategy = 'failover' | 'round-robin' | 'weighted';

/** C-ROUTE-CORE: every strategy, in the order the console offers them. */
export const ROUTING_STRATEGIES: readonly RoutingStrategy[] = [
  'failover',
  'round-robin',
  'weighted',
];

/** C-ROUTE-CORE: the strategy a new route starts with. */
export const DEFAULT_ROUTING_STRATEGY: RoutingStrategy = 'failover';

/** C-ROUTE-CORE: runtime guard for a strategy read off the wire. */
export function isRoutingStrategy(value: unknown): value is RoutingStrategy {
  return typeof value === 'string' && (ROUTING_STRATEGIES as readonly string[]).includes(value);
}

/**
 * C-ROUTE-CORE: one upstream member of a pool as `GET /api/admin/model-routes` returns it.
 *
 * `providerName` and `protocol` are the provider's label and protocol - never a
 * credential and never a `base_url`, which is why this shape is safe to render verbatim.
 */
export interface RouteTargetPublic {
  id: string;
  providerId: string;
  providerName: string;
  /** Protocol of the provider, i.e. what this target can serve (no cross-protocol relay). */
  protocol: Protocol;
  upstreamModelId: string;
  /** Relative traffic share for `weighted`, 1..100. */
  weight: number;
  enabled: boolean;
  /** Ascending priority inside the pool (0-based): the `failover` order. */
  position: number;
}

/** C-ROUTE-CORE: a full route, pool included and in `position` order. */
export interface ModelRoutePublic {
  id: string;
  /** Client-visible model name: unique, case-insensitively, and immutable after create. */
  publicModelId: string;
  /** Human-facing label; freely editable, defaults to `publicModelId`. */
  displayName: string;
  description: string | null;
  /** Injected into every forwarded request; `null` means "leave the body alone". */
  systemPrompt: string | null;
  strategy: RoutingStrategy;
  enabled: boolean;
  /** Failure budget per request, {@link ROUTE_MAX_ATTEMPTS_MIN}..{@link ROUTE_MAX_ATTEMPTS_MAX}. */
  maxAttempts: number;
  targets: RouteTargetPublic[];
  /** Epoch milliseconds (the route tables store integers, not ISO strings). */
  createdAt: number;
  updatedAt: number;
}

/** C-ROUTE-CORE: one target as `POST`/`PATCH /api/admin/model-routes` accepts it. */
export interface RouteTargetInput {
  providerId: string;
  upstreamModelId: string;
  /** Defaults to 1 on the server. */
  weight?: number;
  /** Defaults to true on the server. */
  enabled?: boolean;
}

/** C-ROUTE-CORE: the create payload; `publicModelId` and `targets` are required. */
export interface CreateModelRoutePayload {
  publicModelId: string;
  targets: RouteTargetInput[];
  displayName?: string;
  description?: string | null;
  systemPrompt?: string | null;
  strategy?: RoutingStrategy;
  enabled?: boolean;
  maxAttempts?: number;
}

/**
 * C-ROUTE-CORE: the partial update payload.
 *
 * `publicModelId` is deliberately absent: the kernel refuses a change (it would silently
 * break every client already pointing at the name), so the console cannot even express
 * one. `targets`, when present, replaces the pool as a whole.
 */
export interface UpdateModelRoutePayload {
  displayName?: string;
  description?: string | null;
  systemPrompt?: string | null;
  strategy?: RoutingStrategy;
  enabled?: boolean;
  maxAttempts?: number;
  targets?: RouteTargetInput[];
}

/** C-ADMIN-ROUTE-API: why a target of a pool cannot serve a given protocol. */
export type RouteExclusionReason =
  | 'target_disabled'
  | 'provider_disabled'
  | 'provider_missing'
  | 'protocol_mismatch'
  | 'no_credential';

/** C-ADMIN-ROUTE-API: one target of `POST /api/admin/model-routes/[id]/preview` - selected part. */
export interface RoutePreviewSelected {
  targetId: string;
  providerName: string;
  protocol: Protocol;
  upstreamModelId: string;
  weight: number;
}

/** C-ADMIN-ROUTE-API: one candidate of the dry run, usable or not. */
export interface RoutePreviewCandidate {
  targetId: string;
  providerId: string;
  providerName: string;
  protocol: Protocol;
  upstreamModelId: string;
  weight: number;
  /** Stored pool position, so the console can show the failover order. */
  position: number;
  /** 0-based attempt index for a usable target; `null` when it cannot serve. */
  order: number | null;
  eligible: boolean;
  /** Machine reason when `eligible` is false; `null` for a usable target. */
  reason: RouteExclusionReason | null;
  /** One sentence for `reason`; `null` for a usable target. */
  message: string | null;
  /** A cooling-down target is still eligible, it is merely attempted last. */
  coolingDown: boolean;
  consecutiveFailures: number;
  cooldownUntil: number | null;
}

/**
 * C-ADMIN-ROUTE-API: the dry-run answer of `POST /api/admin/model-routes/[id]/preview`.
 *
 * Everything here is computed by the server (`previewRoutePools` with the rotation cursor
 * held still): the console renders `selected`/`candidates` exactly as they arrive and
 * never re-implements a selection, so what an administrator sees cannot disagree with
 * what the relay would do.
 */
export interface RoutePreviewPayload {
  routeId: string;
  publicModelId: string;
  displayName: string;
  description: string | null;
  strategy: RoutingStrategy;
  enabled: boolean;
  maxAttempts: number;
  /** The pool `selected`/`candidates` describe. */
  protocol: Protocol;
  /** What would be injected into the body; `null` means "leave the body alone". */
  effectiveSystemPrompt: string | null;
  /** The targets the relay would try, in attempt order. */
  selected: RoutePreviewSelected[];
  /** Every target of the pool: attempt order first, then the excluded ones. */
  candidates: RoutePreviewCandidate[];
}

/* ---- C-ROUTE-CORE limits the console mirrors for its own validation ---- */

/** Longest accepted `publicModelId` (validated once, on the server). */
export const ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH = 200;
export const ROUTE_DISPLAY_NAME_MAX_LENGTH = 120;
export const ROUTE_DESCRIPTION_MAX_LENGTH = 2000;
/** Longest accepted `systemPrompt`, measured after trimming - the counter's ceiling. */
export const ROUTE_SYSTEM_PROMPT_MAX_LENGTH = 8000;
export const ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH = 200;
/** A pool with no target would be a route that can never answer. */
export const ROUTE_TARGETS_MIN = 1;
/** Keeps one request's worst-case fan-out bounded. */
export const ROUTE_TARGETS_MAX = 16;
export const ROUTE_TARGET_WEIGHT_MIN = 1;
export const ROUTE_TARGET_WEIGHT_MAX = 100;
export const DEFAULT_ROUTE_TARGET_WEIGHT = 1;
export const ROUTE_MAX_ATTEMPTS_MIN = 1;
export const ROUTE_MAX_ATTEMPTS_MAX = 5;
export const DEFAULT_ROUTE_MAX_ATTEMPTS = 2;

/* -------------------------------------------------------------------------- */
/* Provider credential pool - keys, rotation settings, probes and .txt import  */
/* -------------------------------------------------------------------------- */

/** Last observed outcome of a key (`health`); `availability` is derived from the clock. */
export type CredentialHealth =
  | 'unknown'
  | 'ok'
  | 'rate_limited'
  | 'invalid'
  | 'exhausted'
  | 'error';

export const CREDENTIAL_HEALTHS: readonly CredentialHealth[] = [
  'unknown',
  'ok',
  'rate_limited',
  'invalid',
  'exhausted',
  'error',
];

export type CredentialAvailability = 'available' | 'cooling' | 'disabled';

export const CREDENTIAL_AVAILABILITIES: readonly CredentialAvailability[] = [
  'available',
  'cooling',
  'disabled',
];

/** How a provider's pool picks the next key. */
export type KeyStrategy = 'failover' | 'round-robin' | 'random';

export const KEY_STRATEGIES: readonly KeyStrategy[] = ['round-robin', 'failover', 'random'];

export const DEFAULT_KEY_STRATEGY: KeyStrategy = 'round-robin';

/** One key of a pool as the API exposes it: a mask, never the secret. */
export interface CredentialPublic {
  id: string;
  providerId: string;
  label: string;
  maskedKey: string;
  enabled: boolean;
  health: CredentialHealth;
  availability: CredentialAvailability;
  cooldownUntil: string | null;
  consecutiveFailures: number;
  lastStatus: number | null;
  /** Already redacted and capped by the server. */
  lastError: string | null;
  lastCheckedAt: string | null;
  lastCheckLatencyMs: number | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  successCount: number;
  failureCount: number;
  position: number;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Pool-wide counters. `attention` (enabled and invalid/exhausted) overlaps `cooling`. */
export interface CredentialSummary {
  total: number;
  enabled: number;
  available: number;
  cooling: number;
  attention: number;
  disabled: number;
}

/** Server-side filter of `GET .../credentials`. */
export type CredentialStatusFilter =
  | 'all'
  | 'enabled'
  | 'disabled'
  | 'healthy'
  | 'problem'
  | 'cooling'
  | 'attention';

/** The segment shown at all times; the other filters are reached from the summary tiles. */
export const CREDENTIAL_STATUS_FILTERS: readonly CredentialStatusFilter[] = [
  'all',
  'enabled',
  'disabled',
  'problem',
];

export interface CredentialListQuery {
  search?: string;
  status?: CredentialStatusFilter;
  limit?: number;
  cursor?: string | null;
}

export interface CredentialListPage {
  data: CredentialPublic[];
  nextCursor: string | null;
  summary: CredentialSummary;
}

export interface CreateCredentialPayload {
  apiKey: string;
  label?: string;
  enabled?: boolean;
}

/** Any subset; a new `apiKey` resets the key's health on the server. */
export interface UpdateCredentialPayload {
  label?: string;
  apiKey?: string;
  enabled?: boolean;
  makePrimary?: true;
  resetHealth?: true;
}

/** Answer of one probe (`GET {baseUrl}/v1/models` with a single key). */
export interface CredentialProbeResult {
  ok: boolean;
  /** The provider offers no /v1/models: the key could not be verified either way. */
  inconclusive: boolean;
  health: CredentialHealth;
  status: number | null;
  latencyMs: number | null;
  message: string;
  checkedAt: string | null;
}

export interface CredentialTestOutcome {
  credential: CredentialPublic;
  result: CredentialProbeResult;
}

export type CredentialBulkAction = 'enable' | 'disable' | 'delete' | 'reset-health';

export interface CredentialBulkResult {
  affected: number;
  missing: string[];
}

/** `POST .../credentials/import`: `text` or `keys`, never both. */
export interface ImportKeysPayload {
  text?: string;
  keys?: string[];
  labelPrefix?: string;
  enabled?: boolean;
  dryRun?: boolean;
}

export interface ImportInvalidLine {
  line: number;
  reason: string;
}

/** Statistics of an import (or its dry run); never contains key material. */
export interface ImportReport {
  dryRun: boolean;
  totalLines: number;
  blankLines: number;
  commentLines: number;
  candidates: number;
  imported: number;
  duplicateInFile: number;
  alreadyInPool: number;
  invalid: ImportInvalidLine[];
  invalidTotal: number;
  credentialIds: string[];
}

/* ---- Pool limits the console mirrors (single source: the gateway's validation) ---- */

export const CREDENTIAL_LABEL_MAX_LENGTH = 64;
export const CREDENTIAL_KEY_MIN_LENGTH = 8;
export const CREDENTIAL_KEY_MAX_LENGTH = 4096;
export const PROVIDER_CREDENTIALS_MAX = 2000;
export const IMPORT_KEYS_MAX = 1000;
export const IMPORT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_LABEL_PREFIX_MAX_LENGTH = 32;
export const BULK_IDS_MAX = 500;
export const CREDENTIAL_PAGE_SIZE = 50;
export const CREDENTIAL_PAGE_SIZE_MAX = 500;
export const KEY_MAX_ATTEMPTS_MIN = 1;
export const KEY_MAX_ATTEMPTS_MAX = 10;
export const DEFAULT_KEY_MAX_ATTEMPTS = 3;
