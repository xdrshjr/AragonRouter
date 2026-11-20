/**
 * Shared public types (C4-C8). These describe the JSON shapes returned by the API
 * and are imported by both the gateway and the console UI.
 */

import type { ProbeDecider, ProbeLeg } from '@/lib/provider-credentials/probe-legs';

export type Protocol = 'anthropic' | 'openai';

/**
 * What `request_logs.protocol` may hold: a relay protocol, or `media` for a call to the AI
 * media capability plane. The public `Protocol` stays the two relay protocols on purpose.
 */
export type RequestLogProtocol = Protocol | 'media';

/**
 * C5: never contains the plaintext key or its hash.
 *
 * C-OWNERSHIP added the two owner fields. They are additive on purpose: an owner of
 * `null` is a *system level* key, which is exactly what every key created before the
 * ownership migration means, so old consoles keep working unchanged.
 */
export interface ApiKeyPublic {
  id: string;
  name: string;
  keyPrefix: string;
  /** C-OWNERSHIP: owning account, `null` for a system-level key. */
  ownerUserId: string | null;
  /** C-OWNERSHIP: username of the owner; `null` for system keys and deleted owners. */
  ownerUsername: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** C5 response for `POST /api/admin/keys`: plaintext key is returned exactly once. */
export interface ApiKeyCreated extends ApiKeyPublic {
  key: string;
}

/** C6: `maskedKey` is always a redacted rendering, never the upstream secret. */
export interface ProviderPublic {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  enabled: boolean;
  /** Mask of the primary credential in the pool; `''` when the pool is empty. */
  maskedKey: string;
  createdAt: string;
  /** How the gateway rotates through this provider's credential pool. */
  keyStrategy: KeyStrategy;
  /** Most pool credentials one client request may try (1-10). */
  keyMaxAttempts: number;
  /** Pool counters; see {@link CredentialSummary}. */
  credentials: CredentialSummary;
  /** Usable-key count and alert level; see {@link PoolHealth}. */
  pool: PoolHealth;
  /** Background key check ("patrol") settings and the last run. */
  patrol: PatrolSettings;
}

/** Alert level of a pool; `empty` is a configuration state, not a fault. */
export type PoolLevel = 'ok' | 'low' | 'depleted' | 'empty';

/**
 * Pool counters in the operator's terms. `usable` (enabled, not expired, not cooling,
 * not invalid/exhausted) differs from {@link CredentialSummary.available}, which only
 * subtracts cooldowns; `cooling`, `attention` and `expired` may overlap.
 */
export interface PoolHealth {
  total: number;
  enabled: number;
  usable: number;
  cooling: number;
  attention: number;
  expiring: number;
  expired: number;
  level: PoolLevel;
}

/** Outcome of the last patrol round of a provider. */
export interface PatrolSummary {
  checked: number;
  ok: number;
  failed: number;
  inconclusive: number;
  autoDisabled: number;
  /** The round ran out of time and left some targets for the next one. */
  partial?: boolean;
  /** Every probed key answered "cannot tell": the patrol skips this provider. */
  unsupported?: boolean;
}

export interface PatrolSettings {
  enabled: boolean;
  intervalMin: number;
  /** Consecutive patrol-detected `invalid` results that disable a key; 0 = never. */
  autoDisableAfter: number;
  lastRunAt: string | null;
  lastSummary: PatrolSummary | null;
}

/** One provider whose pool needs attention (shown on the overview). */
export interface PoolAlert {
  providerId: string;
  name: string;
  level: 'low' | 'depleted';
  usable: number;
  enabled: number;
  /** Set for an upstream of the media capability plane: the capability it belongs to. */
  capabilityId?: string;
}

export type KeyStrategy = 'failover' | 'round-robin' | 'random';

export const KEY_STRATEGIES: readonly KeyStrategy[] = ['failover', 'round-robin', 'random'];

export function isKeyStrategy(value: unknown): value is KeyStrategy {
  return typeof value === 'string' && (KEY_STRATEGIES as readonly string[]).includes(value);
}

/** Last observed result for one pool credential (not the live availability). */
export type CredentialHealth =
  | 'unknown'
  | 'ok'
  | 'rate_limited'
  | 'invalid'
  | 'exhausted'
  | 'error';

/** Derived at read time from `enabled` and the cooldown clock; never stored. */
export type CredentialAvailability = 'available' | 'cooling' | 'disabled' | 'expired';

/** Distance to `expiresAt`: `soon` means within 7 days. */
export type CredentialExpiry = 'none' | 'ok' | 'soon' | 'expired';

/** One credential in a provider's pool. Never contains the plaintext key. */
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
  /** Already redacted and clipped to 300 characters. */
  lastError: string | null;
  lastCheckedAt: string | null;
  lastCheckLatencyMs: number | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  successCount: number;
  failureCount: number;
  position: number;
  /** Operator's free-text remark (<= 200 characters); never put a key here. */
  note: string | null;
  expiresAt: string | null;
  expiry: CredentialExpiry;
  /** Soft per-process requests-per-minute cap used to steer rotation; `null` = none. */
  rpmLimit: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * How a failed key failed, counted with the same `WHERE` as the `failed` filter.
 * The three numbers always add up to that filter's `total`.
 */
export interface CredentialFailureBreakdown {
  invalid: number;
  exhausted: number;
  error: number;
}

/** Why one recycle-bin row could not be put back into the pool. */
export type CredentialRestoreFailureReason =
  | 'not_found'
  | 'expired'
  | 'already_present'
  | 'pool_full'
  | 'corrupt';

/** Answer of `POST .../credentials/restore`; a partial success is still a 200. */
export interface CredentialRestoreReport {
  restored: number;
  failed: Array<{ id: string; reason: CredentialRestoreFailureReason }>;
}

/** `attention` (enabled and invalid/exhausted) may overlap with `cooling`. */
export interface CredentialSummary {
  total: number;
  enabled: number;
  available: number;
  cooling: number;
  attention: number;
  disabled: number;
}

/**
 * Which leg of the two-leg probe decided a verdict, and the two legs themselves.
 *
 * The shapes live in `provider-credentials/probe-legs.ts` (a module that imports nothing at
 * runtime) so that `probe.ts` and `probe-combine.ts` can both use them without importing
 * each other; these are the names the API and the console speak.
 */
export type CredentialProbeDecider = ProbeDecider;
export type CredentialProbeLegName = ProbeLeg['name'];
export type CredentialProbeLeg = ProbeLeg;

/** Outcome of probing one credential: `GET {baseUrl}/v1/models` plus one real call. */
export interface CredentialProbeResult {
  ok: boolean;
  /** Neither leg could decide: the key could not be verified. */
  inconclusive: boolean;
  health: CredentialHealth;
  status: number | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
  /** Which leg decided the booked verdict; `none` when the probe stayed inconclusive. */
  decidedBy: CredentialProbeDecider;
  /** Always two entries, `models` first; a leg that did not run has `attempted: false`. */
  legs: CredentialProbeLeg[];
}

/** Report of a `.txt` / list import; carries line numbers, never key content. */
export interface CredentialImportReport {
  dryRun: boolean;
  totalLines: number;
  blankLines: number;
  commentLines: number;
  candidates: number;
  imported: number;
  duplicateInFile: number;
  alreadyInPool: number;
  invalid: Array<{ line: number; reason: string }>;
  invalidTotal: number;
  credentialIds: string[];
  /** Keys already in the pool, by the label they carry (never a key fragment). */
  duplicates: Array<{ line: number; existingLabel: string }>;
  duplicatesTotal: number;
}

export type CredentialEventKind =
  | 'created'
  | 'imported'
  | 'updated'
  | 'key_replaced'
  | 'enabled'
  | 'disabled'
  | 'deleted'
  | 'health_changed'
  | 'reset_health'
  | 'made_primary'
  | 'auto_disabled'
  /** A key came back from the recycle bin (`POST .../credentials/restore`). */
  | 'restored'
  /** Pool-level (`credentialId` is empty): a webhook alert was delivered / given up on. */
  | 'alert_sent'
  | 'alert_failed';

/** One entry of the key timeline. The label is a snapshot: the key may be gone. */
export interface CredentialEvent {
  id: string;
  credentialId: string;
  label: string;
  kind: CredentialEventKind;
  fromHealth: CredentialHealth | null;
  toHealth: CredentialHealth | null;
  status: number | null;
  detail: string | null;
  actor: string;
  createdAt: string;
}

export type UsageWindow = '1h' | '24h' | '7d';

export interface UsageBucket {
  /** Bucket start, epoch ms. */
  t: number;
  requests: number;
  failures: number;
}

export interface CredentialUsageRow {
  credentialId: string;
  requests: number;
  failures: number;
  failovers: number;
  avgLatencyMs: number | null;
  inputTokens: number;
  outputTokens: number;
}

/** Usage attributed to the key that finally served (or last failed) each request. */
export interface CredentialUsage {
  window: UsageWindow;
  perCredential: CredentialUsageRow[];
  pool: { requests: number; failures: number; failoverRate: number; buckets: UsageBucket[] };
  /** Only with `credentialId`: that key's own series. */
  buckets?: UsageBucket[];
}

/** C8: one proxied request. */
export interface RequestLogPublic {
  id: string;
  createdAt: string;
  protocol: RequestLogProtocol;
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
  /** Media capability that served the call (`ai_image`, ...); absent on a relay row. */
  capability?: string | null;
  /** Account the call was made for; absent unless the row carries one. */
  userId?: string | null;
  /** Job / asset the call produced, when it produced one. */
  jobId?: string | null;
  assetId?: string | null;
  /** Agent augmentations the request carried (`r1g2m3`); absent when it carried none. */
  agentApplied?: string | null;
}

/** C7 */
export type StatsRange = '24h' | '7d' | '30d';

export interface StatsTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  errorRate: number;
  avgLatencyMs: number;
}

export interface StatsSeriesPoint {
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

/** Per-capability usage of the media plane (spec 5.13). */
export interface StatsByCapability {
  capability: string;
  requests: number;
  errors: number;
  /**
   * Quota units the calls consumed; `null` while the range holds only rows written before the
   * column existed (an unknown total, not a zero one).
   */
  units: number | null;
  /** Median latency in ms; `null` when the capability has no rows in the range. */
  p50LatencyMs: number | null;
}

export interface StatsPayload {
  range: StatsRange;
  totals: StatsTotals;
  series: StatsSeriesPoint[];
  byModel: StatsByModel[];
  byKey: StatsByKey[];
  /** Media capability usage; empty when no capability call was logged in the range. */
  byCapability?: StatsByCapability[];
}

/** C4: success envelope. */
export interface DataEnvelope<T> {
  data: T;
}

/** C-DTO: role of a database-backed account. */
export type UserRole = 'admin' | 'member';

/** C-DTO: only `active` accounts may authenticate. */
export type UserStatus = 'active' | 'disabled';

export const USER_ROLES: readonly UserRole[] = ['admin', 'member'] as const;
export const USER_STATUSES: readonly UserStatus[] = ['active', 'disabled'] as const;

/**
 * C-TIER: how much of the model catalog an account may use.
 *
 * Declared low to high so that consumers can compare plan levels by index instead
 * of hard-coding another ladder. `USER_TIERS` is the single source of truth: it backs
 * the runtime validator, the DDL CHECK constraint and the console matrix columns.
 */
export type UserTier = 'basic' | 'standard' | 'premium';

/** C-TIER: ordered low -> high. */
export const USER_TIERS: readonly UserTier[] = ['basic', 'standard', 'premium'] as const;

/** C-TIER: the tier every account starts with (registration always writes this). */
export const DEFAULT_USER_TIER: UserTier = 'basic';

/** C-TIER: runtime guard; also rejects non-strings and unknown plan names. */
export function isUserTier(value: unknown): value is UserTier {
  return typeof value === 'string' && (USER_TIERS as readonly string[]).includes(value);
}

/**
 * C-CATALOG: one catalog entry plus its per-tier switch matrix.
 *
 * Declared next to the other wire DTOs because it crosses the server/console
 * boundary; `src/lib/model-catalog.ts` re-exports it, so both documented import
 * paths (`@/lib/types` and `@/lib/model-catalog`) resolve to this one shape.
 */
export interface ModelPublic {
  id: string;
  modelId: string;
  provider: string | null;
  note: string | null;
  enabled: boolean;
  createdAt: string;
  /** Always has all three keys; a tier without a row is `true` (default open). */
  grants: Record<UserTier, boolean>;
}

/**
 * C-ME-API: one model of the caller's own console, as `GET /api/me/models` returns it.
 *
 * Deliberately narrower than {@link ModelPublic}: a member needs the name and the
 * human-facing labels to pick a model, not the grant matrix or the catalog row id.
 * There is no field for an upstream credential or a `base_url` either - those live in
 * the `providers` table, which the member projection never reads - so this DTO cannot
 * grow into a credential leak by accident.
 */
export interface MyModelPublic {
  /** Upstream identifier a client sends as `model`, e.g. `claude-3-5-sonnet`. */
  modelId: string;
  /**
   * Human-facing alias. `null` until an operator sets one: the catalog has no
   * display-name column yet, so the console falls back to {@link modelId}.
   */
  displayName: string | null;
  provider: string | null;
  note: string | null;
  /**
   * C-ME-MODELS: `route` for a virtual model this gateway serves from its own pool,
   * `upstream` for a plain catalog entry (the meaning of an absent field, so every
   * pre-routing producer keeps writing the same four keys).
   */
  kind?: 'route' | 'upstream';
}

/* ------------------------------------------------------------------ *
 * C-ROUTE-CORE: "virtual models" (routes) and the upstream pool behind them.
 *
 * A route is what a client sees as *one* model name; the pool behind it holds
 * several upstream targets. These DTOs cross the server/console boundary, so they
 * live here and `src/lib/model-routes/` re-exports them: both documented import
 * paths resolve to this single definition.
 * ------------------------------------------------------------------ */

/** C-ROUTE-CORE: how a route spreads a request over its usable targets. */
export type RoutingStrategy = 'failover' | 'round-robin' | 'weighted';

/**
 * C-ROUTE-CORE: every strategy, in the order the console offers them.
 *
 * The single source of truth behind the runtime guard, the DDL CHECK constraint and
 * the console picker, so a new strategy cannot appear in one place only.
 */
export const ROUTING_STRATEGIES: readonly RoutingStrategy[] = [
  'failover',
  'round-robin',
  'weighted',
] as const;

/** C-ROUTE-CORE: the strategy a route starts with (priority primary/standby). */
export const DEFAULT_ROUTING_STRATEGY: RoutingStrategy = 'failover';

/** C-ROUTE-CORE: runtime guard; also rejects non-strings and unknown names. */
export function isRoutingStrategy(value: unknown): value is RoutingStrategy {
  return typeof value === 'string' && (ROUTING_STRATEGIES as readonly string[]).includes(value);
}

/**
 * C-ROUTE-CORE: one upstream member of a pool, as the console and the relay see it.
 *
 * `providerName` and `protocol` are resolved from the `providers` row at read time,
 * so the relay never has to join again: an inbound request only needs `providerId`
 * (`base_url` + credential come from `providers`) and `upstreamModelId`.
 */
export interface RouteTargetPublic {
  id: string;
  providerId: string;
  /** Human-facing provider label; never a credential or a base URL. */
  providerName: string;
  /** Protocol of the provider, i.e. the protocol this target can serve. */
  protocol: Protocol;
  /** Real upstream model identifier forwarded to the provider. */
  upstreamModelId: string;
  /** Relative traffic share for `weighted`, 1..100. */
  weight: number;
  enabled: boolean;
  /** Ascending priority inside the pool (0-based), the `failover` order. */
  position: number;
}

/** C-ROUTE-CORE: a full route, including its pool in `position` order. */
export interface ModelRoutePublic {
  id: string;
  /**
   * The name clients send as `model`. Unique (case-insensitively) and **immutable**
   * after creation: changing it would silently break every client that already
   * points at it.
   */
  publicModelId: string;
  /** Console / model-list label; freely editable, defaults to `publicModelId`. */
  displayName: string;
  description: string | null;
  /** Injected into every forwarded request; `null` means "do not touch the body". */
  systemPrompt: string | null;
  strategy: RoutingStrategy;
  enabled: boolean;
  /** Failure budget per request, 1..5. */
  maxAttempts: number;
  /** At least one target, at most {@link ROUTE_TARGETS_MAX}, ordered by `position`. */
  targets: RouteTargetPublic[];
  /** Epoch milliseconds (the route tables store integers, not ISO strings). */
  createdAt: number;
  updatedAt: number;
}

/** C-ROUTE-CORE: one target as accepted by `createRoute` / `updateRoute`. */
export interface RouteTargetInput {
  providerId: string;
  upstreamModelId: string;
  /** Defaults to 1; must be an integer within 1..100. */
  weight?: number;
  /** Defaults to true. */
  enabled?: boolean;
}

/**
 * C-ROUTE-CORE: create/update payload of a route.
 *
 * Every field is optional so the same type serves `PATCH`-style partial updates;
 * `createRoute` requires `publicModelId` and `targets`, and `publicModelId` may only
 * be repeated on update when it equals the stored value (it is immutable).
 */
export interface ModelRouteInput {
  publicModelId?: string;
  displayName?: string;
  description?: string | null;
  systemPrompt?: string | null;
  strategy?: RoutingStrategy;
  enabled?: boolean;
  maxAttempts?: number;
  targets?: RouteTargetInput[];
}

/** C-SCHEMA: `settings.registration_enabled`, a missing row means "open". */
export const REGISTRATION_ENABLED_KEY = 'registration_enabled';

/** C-DTO: every user field the API may expose. Never the password hash. */
export interface UserPublic {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
  status: UserStatus;
  /** C-TIER: plan of the account; admins are unrestricted regardless of this value. */
  tier: UserTier;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

/** C-DTO: one device/session as shown in the console. */
export interface UserSessionPublic {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
}

/** C-DTO: user plus the sessions the console lists on the detail page. */
export interface UserDetailPublic extends UserPublic {
  sessions: UserSessionPublic[];
}

/** C-GUARD: the authenticated actor a route handler receives. */
export interface AuthContext {
  session: {
    id: string;
    userId: string;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
    userAgent: string | null;
    ip: string | null;
  };
  user: {
    id: string;
    username: string;
    role: UserRole;
    status: UserStatus;
  };
}

/** C-CAPTCHA: what `GET /api/auth/captcha` returns. */
export interface CaptchaChallengePublic {
  challengeId: string;
  imageDataUrl: string;
  expiresAt: string;
}

/** C-DTO: `registration_enabled` as the UI consumes it. */
export interface RegistrationSetting {
  enabled: boolean;
}

/** C4: failure envelope. */
export interface ErrorEnvelope {
  error: { message: string };
}

/** C4: list envelope. */
export interface ListEnvelope<T> {
  data: T[];
  nextCursor?: string | null;
}

/** C2: client-facing error body (Anthropic-compatible). */
export interface ClientErrorBody {
  type: 'error';
  error: { type: string; message: string };
}

/** Upstream protocols the relay understands. */
export const PROTOCOLS: readonly Protocol[] = ['anthropic', 'openai'] as const;

export function isProtocol(value: unknown): value is Protocol {
  return value === 'anthropic' || value === 'openai';
}

/** Events an alert webhook can subscribe to. */
export type AlertWebhookEvent =
  | 'pool.low'
  | 'pool.depleted'
  | 'pool.recovered'
  | 'credential.auto_disabled'
  | 'agent.breaker_open';

/** The outcome of the most recent webhook delivery (a test counts). */
export interface WebhookDelivery {
  at: string;
  event: string;
  ok: boolean;
  status: number | null;
  reason: string | null;
}

/** What `GET /api/admin/alerts/webhook` shows: never the signing secret. */
export interface AlertWebhookConfig {
  url: string | null;
  secretSet: boolean;
  events: AlertWebhookEvent[];
  lastDelivery: WebhookDelivery | null;
}

/* ------------------------------------------------------------------ *
 * C-EGRESS: the Airport Egress Pool.
 *
 * The domain unions live in `src/lib/egress/types.ts` (a dependency-free module) and are
 * re-exported here, so the server kernel and the wire DTOs cannot disagree about which
 * health values or engines exist. No DTO below ever carries a subscription URL, a
 * credential or a node address: the console only needs names, counters and health.
 * ------------------------------------------------------------------ */

import type {
  AirportProtocol,
  EgressEngine,
  EgressExclusionReason,
  EgressMode,
  NodeHealth,
  NodeStrategy,
} from '@/lib/egress/types';

export type {
  AirportProtocol,
  EgressEngine,
  EgressExclusionReason,
  EgressMode,
  NodeHealth,
  NodeStrategy,
};

/** Traffic counters a subscription advertises in `subscription-userinfo`. */
export interface AirportTrafficSnapshot {
  uploadBytes: number | null;
  downloadBytes: number | null;
  totalBytes: number | null;
}

/** Node counters of one airport, computed in one query (never stale, never accumulated). */
export interface AirportHealthSummary {
  nodes: number;
  healthy: number;
  degraded: number;
  failing: number;
  unsupported: number;
  cooling: number;
}

/** One airport (a subscription) as the console lists it. */
export interface AirportPublic {
  id: string;
  name: string;
  enabled: boolean;
  autoSync: boolean;
  syncIntervalMin: number;
  /** `https://host/path?token=[redacted]` - the plaintext URL never leaves the server. */
  subscriptionUrlHint: string;
  lastSyncAt: string | null;
  lastSyncStatus: AirportSyncStatus | null;
  lastSyncError: string | null;
  traffic: AirportTrafficSnapshot | null;
  expiresAt: string | null;
  nodeCount: number;
  summary: AirportHealthSummary;
  createdAt: string;
  updatedAt: string;
}

export type AirportSyncStatus = 'ok' | 'failed' | 'partial';

/** One dialable node; the credential appears only as a mask. */
export interface AirportNodePublic {
  id: string;
  airportId: string;
  airportName: string;
  name: string;
  groupName: string | null;
  protocol: string;
  server: string;
  port: number;
  transport: string | null;
  security: string | null;
  sni: string | null;
  /** Masked tail of the credential (`••••abcd`), never the value. */
  credentialHint: string | null;
  /** Whitelisted transport parameters; never contains a credential. */
  params: Record<string, string> | null;
  /** Name inside the mihomo configuration, for core nodes only. */
  coreName: string | null;
  engine: EgressEngine | 'unsupported';
  source: 'subscription' | 'manual';
  enabled: boolean;
  position: number;
  health: NodeHealth;
  consecutiveFailures: number;
  cooldownUntil: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  missingSince: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One subscription sync run (a dry run leaves a row too, that is the point). */
export interface AirportSyncRun {
  id: string;
  airportId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | AirportSyncStatus;
  mode: 'dry-run' | 'apply';
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  error: string | null;
  actor: string;
}

/** What one sync did to one node; the report is the only place this detail exists. */
export interface AirportSyncReportNode {
  fingerprint: string;
  name: string;
  action: 'add' | 'update' | 'remove' | 'keep' | 'skip';
  reason?: string;
}

export interface AirportSyncReport {
  runId: string;
  status: AirportSyncStatus;
  /** True when nothing was written to the node table (the API ran a preview). */
  dryRun: boolean;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  /** Entries a cleaner name replaced: imported, but not under the banner's name. */
  replaced?: number;
  nodes: AirportSyncReportNode[];
  /**
   * Flow/expiry snapshot of the subscription.
   *
   * `expiresAt` is **epoch ms**, exactly like the `subscription-userinfo` header it is parsed
   * from. It used to be declared as an ISO string while the kernel produced a number, so the
   * console's text reader rejected it and the expiry was always blank (P1-8).
   */
  userinfo: (AirportTrafficSnapshot & { expiresAt: number | null }) | null;
  format: string | null;
  error: string | null;
  durationMs: number;
}

/** Outcome of a (manual or scheduled) node test. */
export interface AirportNodeTestResult {
  nodeId: string;
  name: string;
  ok: boolean;
  latencyMs: number;
  health: NodeHealth;
  message: string;
  checkedAt: string;
}

export interface AirportTestSummary {
  tested: number;
  ok: number;
  failed: number;
  skipped: number;
  truncated: boolean;
  pending: number;
  durationMs: number;
  results: AirportNodeTestResult[];
}

/** One airport of a provider's pool, as the binding dialog lists it. */
export interface ProviderEgressAirportSummary {
  id: string;
  name: string;
  /** `provider_egress_airports.position`: the failover order of the pool. */
  position: number;
  nodeCount: number;
  healthy: number;
}

/** How one provider leaves the building. */
export interface ProviderEgressPublic {
  providerId: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  airports: ProviderEgressAirportSummary[];
  pinnedNodeId: string | null;
  pinnedNodeName: string | null;
  allowDirectFallback: boolean;
  updatedAt: string;
}

/** State of the egress engines, as the `/console/airports` header card shows it. */
export interface EgressStatusPayload {
  engine: EgressEngine;
  core: {
    enabled: boolean;
    running: boolean;
    version: string | null;
    binPath: string | null;
    pid: number | null;
    startedAt: string | null;
    restarts: number;
    lastError: string | null;
    lanes: Array<{ index: number; port: number; group: string; nodeId: string | null }>;
  };
  builtin: { protocols: string[] };
  probe: { url: string; timeoutMs: number };
  nodes: { total: number; supported: number; unsupported: number };
}

/** An airport whose every node is unhealthy; rendered next to the pool alerts. */
export interface EgressAlert {
  airportId: string;
  name: string;
  level: 'depleted';
  nodes: number;
  healthy: number;
}
