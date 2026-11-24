/**
 * Schema of the AI media capability plane (spec §8).
 *
 * Kept apart from `db.ts` on purpose and it must never import it: `db.ts` splices these
 * strings into its own boot sequence, so an import the other way would be a cycle.
 * Everything here is idempotent (`IF NOT EXISTS`) like the rest of the schema.
 */

/** Ten new tables plus their indexes. Times are epoch ms, booleans are 0/1. */
export const MEDIA_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS capabilities (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  default_daily_limit INTEGER NOT NULL DEFAULT 0
    CHECK (default_daily_limit BETWEEN 0 AND 100000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS capability_tier_grants (
  capability_id TEXT NOT NULL REFERENCES capabilities (id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  allowed INTEGER NOT NULL DEFAULT 1 CHECK (allowed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (capability_id, tier)
);

CREATE TABLE IF NOT EXISTS capability_providers (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL REFERENCES capabilities (id) ON DELETE CASCADE,
  preset TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  timeout_ms INTEGER NOT NULL DEFAULT 120000 CHECK (timeout_ms BETWEEN 1000 AND 900000),
  key_strategy TEXT NOT NULL DEFAULT 'failover'
    CHECK (key_strategy IN ('failover', 'round-robin', 'random')),
  key_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10),
  key_cursor INTEGER NOT NULL DEFAULT 0,
  last_test_outcome TEXT,
  last_test_at INTEGER,
  last_test_latency_ms INTEGER,
  last_test_reason TEXT,
  last_live_ok INTEGER,
  last_live_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  alert_level TEXT NOT NULL DEFAULT 'ok',
  alert_notified_at INTEGER,
  alert_failures INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_capability_providers_name
  ON capability_providers (capability_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_capability_providers_pool
  ON capability_providers (capability_id, enabled, position);

CREATE TABLE IF NOT EXISTS capability_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES capability_providers (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown', 'ok', 'rate_limited', 'invalid', 'exhausted', 'error')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_status INTEGER,
  last_error TEXT,
  last_checked_at INTEGER,
  last_check_latency_ms INTEGER,
  last_check_outcome TEXT,
  last_used_at INTEGER,
  last_success_at INTEGER,
  last_failure_at INTEGER,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  expires_at INTEGER,
  rpm_limit INTEGER CHECK (rpm_limit IS NULL OR rpm_limit BETWEEN 1 AND 100000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider_id, key_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_capability_credentials_pool
  ON capability_credentials (provider_id, enabled, position, id);

CREATE TABLE IF NOT EXISTS capability_provider_egress (
  provider_id TEXT PRIMARY KEY REFERENCES capability_providers (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'direct' CHECK (mode IN ('direct', 'airport')),
  strategy TEXT NOT NULL DEFAULT 'round-robin'
    CHECK (strategy IN ('failover', 'round-robin', 'random')),
  pinned_node_id TEXT REFERENCES airport_nodes (id) ON DELETE SET NULL,
  allow_direct_fallback INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS capability_provider_egress_airports (
  provider_id TEXT NOT NULL REFERENCES capability_providers (id) ON DELETE CASCADE,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, airport_id)
);

CREATE INDEX IF NOT EXISTS idx_capability_provider_egress_airports_airport
  ON capability_provider_egress_airports (airport_id);

CREATE TABLE IF NOT EXISTS capability_quotas (
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'key')),
  scope_id TEXT NOT NULL,
  capability_id TEXT NOT NULL,
  daily_limit INTEGER CHECK (daily_limit IS NULL OR daily_limit BETWEEN 0 AND 100000),
  used_today INTEGER NOT NULL DEFAULT 0 CHECK (used_today >= 0),
  window_started_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope_type, scope_id, capability_id)
);

CREATE TABLE IF NOT EXISTS capability_events (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  provider_id TEXT NOT NULL DEFAULT '',
  credential_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  from_health TEXT,
  to_health TEXT,
  status INTEGER,
  detail TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_capability_events_provider
  ON capability_events (provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capability_events_capability
  ON capability_events (capability_id, created_at DESC);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio')),
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  title TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('generated', 'ingest', 'admin_test')),
  capability_id TEXT,
  provider_id TEXT,
  job_id TEXT,
  user_id TEXT,
  owner_api_key_id TEXT,
  attribution_json TEXT,
  expires_at INTEGER,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_assets_sha ON media_assets (sha256, deleted_at);
CREATE INDEX IF NOT EXISTS idx_media_assets_user
  ON media_assets (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_media_assets_expiry
  ON media_assets (expires_at) WHERE deleted_at IS NULL AND expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS media_jobs (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  credential_id TEXT,
  user_id TEXT,
  api_key_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'expired', 'cancelled')),
  phase TEXT CHECK (phase IS NULL OR phase IN ('queued', 'generating', 'downloading', 'ready')),
  upstream_task_id TEXT,
  model TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  attempts INTEGER NOT NULL DEFAULT 0,
  poll_count INTEGER NOT NULL DEFAULT 0,
  next_poll_at INTEGER,
  last_polled_at INTEGER,
  deadline_at INTEGER NOT NULL,
  asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  error_code TEXT,
  error_message TEXT,
  origin TEXT NOT NULL DEFAULT 'api' CHECK (origin IN ('api', 'admin_test')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_media_jobs_due ON media_jobs (status, next_poll_at);
CREATE INDEX IF NOT EXISTS idx_media_jobs_user ON media_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_jobs_created ON media_jobs (created_at DESC);
`.trim();

/** Mirror of `AdditiveColumn` in `db.ts`, declared locally to keep this file import-free. */
export interface MediaAdditiveColumn {
  table: string;
  column: string;
  definition: string;
}

/**
 * Seven nullable columns on `request_logs` (then the three alert columns of
 * `capability_providers`). NULL on an old log row in the first six means "not a media call".
 * `user_id` ships in the first tranche so "what did this account spend" is queryable.
 * `capability_units` is the quota units the call finally consumed; it is only ever summed, so
 * it has no index, and NULL (a row from before the column) must stay distinguishable from 0.
 */
export const MEDIA_ADDITIVE_COLUMNS: readonly MediaAdditiveColumn[] = [
  { table: 'request_logs', column: 'capability', definition: 'capability TEXT' },
  {
    table: 'request_logs',
    column: 'capability_provider_id',
    definition: 'capability_provider_id TEXT',
  },
  { table: 'request_logs', column: 'job_id', definition: 'job_id TEXT' },
  { table: 'request_logs', column: 'asset_id', definition: 'asset_id TEXT' },
  { table: 'request_logs', column: 'user_id', definition: 'user_id TEXT' },
  {
    table: 'request_logs',
    column: 'capability_units',
    definition: 'capability_units INTEGER',
  },
  // The operator sentence behind the stable `error` code. `error` has to stay enumerable (log
  // filters and the documented code table depend on it), so what the transport actually said -
  // `connect ETIMEDOUT 180.184.47.154:443` - is kept here instead of being folded into it.
  { table: 'request_logs', column: 'error_detail', definition: 'error_detail TEXT' },
  // The pool-alert state machine of an upstream, column for column the one `providers` has.
  {
    table: 'capability_providers',
    column: 'alert_level',
    definition: "alert_level TEXT NOT NULL DEFAULT 'ok'",
  },
  {
    table: 'capability_providers',
    column: 'alert_notified_at',
    definition: 'alert_notified_at INTEGER',
  },
  {
    table: 'capability_providers',
    column: 'alert_failures',
    definition: 'alert_failures INTEGER NOT NULL DEFAULT 0',
  },
];

/**
 * Indexes over the additive columns above. They must not live in the DDL string: on a
 * legacy database the DDL runs before the `ALTER`, so they would fail with "no such column".
 */
export const MEDIA_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [
  {
    table: 'request_logs',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_request_logs_capability ' +
      'ON request_logs (capability, created_at DESC) WHERE capability IS NOT NULL',
  },
  {
    table: 'request_logs',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_request_logs_user ' +
      'ON request_logs (user_id, created_at DESC) WHERE user_id IS NOT NULL',
  },
];
