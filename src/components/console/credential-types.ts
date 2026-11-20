/**
 * Wire types and limits of the provider key pool: keys, rotation settings, probes, the
 * `.txt` import, events, usage and the patrol.
 *
 * Split out of `types.ts` (which stays the console's DTO barrel and re-exports everything
 * here) to keep that file under the project's size limit. Import from
 * `@/components/console/types`, not from this file.
 */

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

export type CredentialAvailability = 'available' | 'cooling' | 'disabled' | 'expired';

export const CREDENTIAL_AVAILABILITIES: readonly CredentialAvailability[] = [
  'available',
  'cooling',
  'disabled',
  'expired',
];

/** Distance to `expiresAt`; `soon` means within 7 days. */
export type CredentialExpiry = 'none' | 'ok' | 'soon' | 'expired';

export const CREDENTIAL_EXPIRIES: readonly CredentialExpiry[] = ['none', 'ok', 'soon', 'expired'];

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
  /** Operator's remark (<= 200 characters); never a place for a key. */
  note: string | null;
  expiresAt: string | null;
  expiry: CredentialExpiry;
  /** Soft per-process requests-per-minute cap that steers rotation; `null` = none. */
  rpmLimit: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/**
 * How the `failed` filter breaks down, counted with the same `WHERE` as that filter.
 * The three numbers always add up to the filter's `total`.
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

/** Pool-wide counters. `attention` (enabled and invalid/exhausted) overlaps `cooling`. */
export interface CredentialSummary {
  total: number;
  enabled: number;
  available: number;
  cooling: number;
  attention: number;
  disabled: number;
}

/**
 * Server-side filter of `GET .../credentials`.
 *
 * `problem` is "anything that needs a look" and includes keys that are merely rate
 * limited; `failed` is "the tests failed" and deliberately excludes them, because it is
 * the filter whose matches the one-click cleanup deletes.
 */
export type CredentialStatusFilter =
  | 'all'
  | 'enabled'
  | 'disabled'
  | 'healthy'
  | 'problem'
  | 'failed'
  | 'cooling'
  | 'attention'
  | 'expiring'
  | 'expired';

/** The segment shown at all times; the other filters are reached from the summary tiles. */
export const CREDENTIAL_STATUS_FILTERS: readonly CredentialStatusFilter[] = [
  'all',
  'enabled',
  'disabled',
  'problem',
  'failed',
];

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

export const CREDENTIAL_SORT_KEYS: readonly CredentialSortKey[] = [
  'priority',
  'label',
  'health',
  'lastUsed',
  'lastChecked',
  'latency',
  'failures',
  'expires',
  'created',
];

export type SortOrder = 'asc' | 'desc';

/**
 * Every filter the gateway accepts (the URL may carry any of them).
 * A value missing here is silently read back as `all` by `parsePoolUrl`, which would turn
 * "clean up the failed keys" into "act on the whole pool", so this list is pinned by a test.
 */
export const CREDENTIAL_ALL_STATUS_FILTERS: readonly CredentialStatusFilter[] = [
  'all',
  'enabled',
  'disabled',
  'healthy',
  'problem',
  'failed',
  'cooling',
  'attention',
  'expiring',
  'expired',
];

export interface CredentialListQuery {
  search?: string;
  status?: CredentialStatusFilter;
  limit?: number;
  cursor?: string | null;
  sort?: CredentialSortKey;
  order?: SortOrder;
  /** Page start for any sort other than priority-ascending (which pages by cursor). */
  offset?: number;
}

export interface CredentialListPage {
  data: CredentialPublic[];
  nextCursor: string | null;
  summary: CredentialSummary;
  /** Keys matching the filters, whatever the page; `null` from a server without it. */
  total: number | null;
}

/** The filter half of a view: what "select all N matching" and the id walk are scoped by. */
export interface CredentialFilter {
  search?: string;
  status?: CredentialStatusFilter;
}

/** `GET .../credentials/ids`: every id matching a filter, in priority order. */
export interface CredentialIdScope {
  ids: string[];
  total: number;
  truncated: boolean;
  /** Only for `status=failed`: how those matches break down. */
  breakdown?: CredentialFailureBreakdown;
}

export interface CreateCredentialPayload {
  apiKey: string;
  label?: string;
  enabled?: boolean;
  note?: string | null;
  /** ISO 8601 or `YYYY-MM-DD` (end of that UTC day); `null` = never. */
  expiresAt?: string | null;
  rpmLimit?: number | null;
}

/** Any subset; a new `apiKey` resets the key's health on the server. */
export interface UpdateCredentialPayload {
  label?: string;
  apiKey?: string;
  enabled?: boolean;
  makePrimary?: true;
  resetHealth?: true;
  note?: string | null;
  expiresAt?: string | null;
  rpmLimit?: number | null;
}

/** Which leg decided a probe's verdict; `none` when neither could decide. */
export type CredentialProbeDecider = 'models' | 'inference' | 'none';

export const CREDENTIAL_PROBE_DECIDERS: readonly CredentialProbeDecider[] = [
  'models',
  'inference',
  'none',
];

export type CredentialProbeLegName = 'models' | 'inference';

export const CREDENTIAL_PROBE_LEG_NAMES: readonly CredentialProbeLegName[] = [
  'models',
  'inference',
];

/**
 * One leg of a probe. Mirror of the server shape, never imported from it: the console is
 * built and deployed on its own.
 */
export interface CredentialProbeLeg {
  name: CredentialProbeLegName;
  /** `false` means the leg did not run - not that it failed. */
  attempted: boolean;
  ok: boolean;
  inconclusive: boolean;
  status: number | null;
  latencyMs: number | null;
  /** The model the real call used; `null` for the connectivity leg. */
  model: string | null;
  /** Already redacted and clipped by the server. */
  message: string;
}

/** Answer of one probe: `GET {baseUrl}/v1/models` plus, usually, one real call. */
export interface CredentialProbeResult {
  ok: boolean;
  /** Neither leg could decide: the key could not be verified either way. */
  inconclusive: boolean;
  health: CredentialHealth;
  status: number | null;
  latencyMs: number | null;
  message: string;
  checkedAt: string | null;
  /** Which leg decided; `models` when an older server does not say. */
  decidedBy: CredentialProbeDecider;
  /** Both legs; `[]` when an older server does not send them. */
  legs: CredentialProbeLeg[];
}

export interface CredentialTestOutcome {
  credential: CredentialPublic;
  result: CredentialProbeResult;
}

export type CredentialBulkAction =
  | 'enable'
  | 'disable'
  | 'delete'
  | 'reset-health'
  | 'set-expiry'
  | 'clear-expiry';

/**
 * What a bulk request acts on: explicit ids, or a filter together with the number of
 * matches the operator confirmed (the gateway refuses the request if that number moved).
 */
export type CredentialBulkScope =
  | { ids: readonly string[] }
  | { filter: CredentialFilter; expectedTotal: number };

export interface CredentialBulkResult {
  affected: number;
  missing: string[];
  /** `action: 'delete'` only: the recycle-bin batch the Undo button addresses. */
  batchId: string | null;
}

export interface CredentialEvent {
  id: string;
  /** Empty for a summary event of a bulk action or an import. */
  credentialId: string;
  /** The key's label when the event happened; the key may be gone since. */
  label: string;
  kind: CredentialEventKind;
  fromHealth: CredentialHealth | null;
  toHealth: CredentialHealth | null;
  status: number | null;
  detail: string | null;
  actor: string;
  createdAt: string;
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
  /** The key came back from the recycle bin (an undo). */
  | 'restored'
  | 'alert_sent'
  | 'alert_failed';

export interface CredentialEventPage {
  data: CredentialEvent[];
  nextCursor: string | null;
}

export type UsageWindow = '1h' | '24h' | '7d';

export const USAGE_WINDOWS: readonly UsageWindow[] = ['1h', '24h', '7d'];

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

export interface CredentialUsage {
  window: UsageWindow;
  perCredential: CredentialUsageRow[];
  pool: { requests: number; failures: number; failoverRate: number; buckets: UsageBucket[] };
  /** Present when a single key was asked for. */
  buckets?: UsageBucket[];
}

/** Alert level of a pool; `empty` is a to-do, not a fault. */
export type PoolLevel = 'ok' | 'low' | 'depleted' | 'empty';

/** `usable` differs from the summary's `available`: it also drops invalid / expired keys. */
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

export interface PatrolSummary {
  checked: number;
  ok: number;
  failed: number;
  inconclusive: number;
  autoDisabled: number;
  partial?: boolean;
  unsupported?: boolean;
}

export interface PatrolSettings {
  enabled: boolean;
  intervalMin: number;
  autoDisableAfter: number;
  lastRunAt: string | null;
  lastSummary: PatrolSummary | null;
}

export interface PoolAlert {
  providerId: string;
  name: string;
  level: 'low' | 'depleted';
  usable: number;
  enabled: number;
  /** Set for an upstream of the media capability plane: the capability it belongs to. */
  capabilityId?: string;
}

/** `POST .../credentials/import`: `text` or `keys`, never both. */
export type ImportFormat = 'keys' | 'key-label';

export const IMPORT_FORMATS: readonly ImportFormat[] = ['keys', 'key-label'];

export interface ImportKeysPayload {
  text?: string;
  keys?: string[];
  format?: ImportFormat;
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
  /** Keys already in the pool, by the label they carry (never a key fragment). */
  duplicates: ImportDuplicate[];
  duplicatesTotal: number;
}

export interface ImportDuplicate {
  line: number;
  existingLabel: string;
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
export const CREDENTIAL_NOTE_MAX_LENGTH = 200;
export const RPM_LIMIT_MIN = 1;
export const RPM_LIMIT_MAX = 100_000;
export const FILTER_SCOPE_MAX = 2000;
export const UNDO_DELETE_MAX = 19;
/** How long the Undo button stays on screen; the delete itself is immediate. */
export const UNDO_DELETE_MS = 8000;
export const PATROL_INTERVAL_MIN = 5;
export const PATROL_INTERVAL_MAX = 1440;
export const PATROL_INTERVAL_DEFAULT = 30;
export const PATROL_BATCH = 10;
export const AUTO_DISABLE_MAX = 20;
export const KEY_MAX_ATTEMPTS_MIN = 1;
export const KEY_MAX_ATTEMPTS_MAX = 10;
export const DEFAULT_KEY_MAX_ATTEMPTS = 3;

/** Events an alert webhook can subscribe to. */
export type AlertWebhookEvent =
  | 'pool.low'
  | 'pool.depleted'
  | 'pool.recovered'
  | 'credential.auto_disabled'
  | 'agent.breaker_open';

export const ALERT_WEBHOOK_EVENTS: readonly AlertWebhookEvent[] = [
  'pool.low',
  'pool.depleted',
  'pool.recovered',
  'credential.auto_disabled',
  'agent.breaker_open',
];

/** The most recent webhook delivery, a test send included. */
export interface WebhookDelivery {
  at: string;
  event: string;
  ok: boolean;
  status: number | null;
  reason: string | null;
}

/** `GET /api/admin/alerts/webhook`: the signing secret is never part of it. */
export interface AlertWebhookConfig {
  url: string | null;
  secretSet: boolean;
  events: AlertWebhookEvent[];
  lastDelivery: WebhookDelivery | null;
}

export interface WebhookTestResult {
  ok: boolean;
  status: number | null;
  reason: string | null;
}
