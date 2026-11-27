import fs from 'node:fs';
import path from 'node:path';
import { SKILL_INSTALL_SCHEMA_DDL } from '@/lib/skill-install/schema';
import {
  BILLING_ADDITIVE_COLUMNS,
  BILLING_ADDITIVE_COLUMN_INDEXES,
  BILLING_SCHEMA_DDL,
  BILLING_SEED_SQL,
} from '@/lib/billing/schema';
import { getDatabasePath } from '@/lib/env';
import { migrateLegacyProviderKeys } from '@/lib/provider-credentials/legacy-migration';
import {
  AGENT_ADDITIVE_COLUMNS,
  AGENT_ADDITIVE_COLUMN_INDEXES,
  AGENT_SCHEMA_DDL,
} from '@/lib/agent/schema';
import {
  MEDIA_ADDITIVE_COLUMNS,
  MEDIA_ADDITIVE_COLUMN_INDEXES,
  MEDIA_SCHEMA_DDL,
} from '@/lib/media/schema';
import {
  SKILL_ADDITIVE_COLUMNS,
  SKILL_ADDITIVE_COLUMN_INDEXES,
  SKILL_SCHEMA_DDL,
} from '@/lib/agent/skills/schema';
import { TRACE_SCHEMA_DDL } from '@/lib/trace/schema';

/**
 * Minimal structural types for `node:sqlite`.
 *
 * They are declared locally (instead of relying on `@types/node`) so that the
 * data layer keeps compiling on every Node 22 minor release, where the sqlite
 * type declarations are still experimental and keep changing.
 */
export type SqliteValue = string | number | bigint | null | Uint8Array;

export interface SqliteStatement {
  all(...params: SqliteValue[]): Record<string, SqliteValue>[];
  get(...params: SqliteValue[]): Record<string, SqliteValue> | undefined;
  run(...params: SqliteValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

export interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (location: string, options?: { readBigInts?: boolean }) => SqliteDatabase;
}

export class SqliteUnavailableError extends Error {
  constructor(message: string = NODE_SQLITE_HINT) {
    super(message);
    this.name = 'SqliteUnavailableError';
  }
}

/**
 * Actionable error text required by the acceptance criteria: it must mention the
 * minimum supported Node.js version.
 */
export const NODE_SQLITE_HINT =
  'node:sqlite is unavailable in this Node.js runtime. AragonRouter requires Node >= 22.5 ' +
  '(check `node --version`). Upgrade Node.js to 22.5 or newer ' +
  '(the sqlite module ships built in), ' +
  'or start Node with --experimental-sqlite on 22.5+ builds that still gate it.';

/**
 * Inline schema (C12). Deliberately a string and not a `.sql` file: Next.js server
 * bundling does not copy arbitrary asset files next to the compiled handler.
 *
 * Every statement is idempotent, so running the migration on each boot is safe.
 *
 * C-TIER / C-CATALOG / C-OWNERSHIP added columns to two tables that already exist in
 * deployed databases. `CREATE TABLE IF NOT EXISTS` is a no-op there, so the new
 * columns are also declared in {@link ADDITIVE_COLUMNS} and applied by
 * {@link applyAdditiveColumnMigrations}: SQLite has no `ADD COLUMN IF NOT EXISTS`,
 * and re-running a bare `ALTER TABLE` would abort the whole boot with
 * "duplicate column name". The columns are listed here as well so that a *fresh*
 * database is created complete in one pass.
 *
 * C-ROUTE-CORE (same reasoning) adds the four route tables below plus four additive
 * `request_logs` columns. The route tables declare real foreign keys (`ON DELETE
 * CASCADE`) because `PRAGMA foreign_keys = ON`, so deleting a provider or a route can
 * never leave a target row pointing at nothing.
 */
export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  owner_user_id TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  key_strategy TEXT NOT NULL DEFAULT 'round-robin'
    CHECK (key_strategy IN ('failover', 'round-robin', 'random')),
  key_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10),
  key_cursor INTEGER NOT NULL DEFAULT 0,
  patrol_enabled INTEGER NOT NULL DEFAULT 0,
  patrol_interval_min INTEGER NOT NULL DEFAULT 30
    CHECK (patrol_interval_min BETWEEN 5 AND 1440),
  auto_disable_after INTEGER NOT NULL DEFAULT 0 CHECK (auto_disable_after BETWEEN 0 AND 20),
  patrol_last_run_at INTEGER,
  patrol_last_summary TEXT,
  alert_level TEXT NOT NULL DEFAULT 'ok',
  alert_notified_at INTEGER,
  alert_failures INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS provider_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown', 'ok', 'rate_limited', 'invalid', 'exhausted', 'error')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_status INTEGER,
  last_error TEXT,
  last_checked_at INTEGER,
  last_check_latency_ms INTEGER,
  last_used_at INTEGER,
  last_success_at INTEGER,
  last_failure_at INTEGER,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  note TEXT,
  expires_at INTEGER,
  rpm_limit INTEGER CHECK (rpm_limit IS NULL OR rpm_limit BETWEEN 1 AND 100000),
  patrol_invalid_streak INTEGER NOT NULL DEFAULT 0,
  UNIQUE (provider_id, key_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_provider_credentials_pool
  ON provider_credentials (provider_id, enabled, position, id);
CREATE INDEX IF NOT EXISTS idx_provider_credentials_cooldown
  ON provider_credentials (provider_id, cooldown_until);

CREATE TABLE IF NOT EXISTS credential_events (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  from_health TEXT,
  to_health TEXT,
  status INTEGER,
  detail TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- C-CRED-DELETE: the recycle bin behind "Undo". A delete writes the whole row here in the
-- same transaction that removes it from provider_credentials, so the undo survives a
-- refresh. key_enc / key_fingerprint are real columns (not part of payload) because
-- scripts/rotate-encryption-key.mjs works table-by-table and column-by-column: ciphertext
-- hidden inside JSON would survive an ENCRYPTION_KEY rotation unreadable, and "Undo" would
-- fail silently. id is the deleted credential's id, so a second delete of the same row
-- must clear the old snapshot first (see pushTrash).
CREATE TABLE IF NOT EXISTS credential_trash (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  label TEXT NOT NULL,
  key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  payload TEXT NOT NULL,
  deleted_by TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credential_trash_batch
  ON credential_trash (provider_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_credential_trash_expiry
  ON credential_trash (expires_at);

CREATE INDEX IF NOT EXISTS idx_credential_events_credential
  ON credential_events (credential_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credential_events_provider
  ON credential_events (provider_id, created_at DESC);

CREATE TABLE IF NOT EXISTS request_logs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  path TEXT NOT NULL,
  model TEXT,
  upstream TEXT,
  status INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  api_key_id TEXT,
  error TEXT,
  stream INTEGER NOT NULL DEFAULT 0,
  route_id TEXT,
  route_model TEXT,
  upstream_model TEXT,
  attempts INTEGER,
  credential_id TEXT,
  credential_attempts INTEGER,
  -- C-EGRESS: which egress node carried the request. Nullable without a default on
  -- purpose: NULL means "direct / no such concept", never a sentinel string.
  egress_airport_id TEXT,
  egress_node_id TEXT,
  egress_node_name TEXT,
  egress_attempts INTEGER,
  capability TEXT,
  capability_provider_id TEXT,
  job_id TEXT,
  asset_id TEXT,
  user_id TEXT,
  capability_units INTEGER,
  agent_applied TEXT,
  -- Media diagnosis F5: the operator sentence behind the stable error code.
  error_detail TEXT,
  -- C-TRACE: the forensic trace of this request; NULL = not captured. Declared here *and* in
  -- ADDITIVE_COLUMNS, so a fresh database needs no ALTER and an old one gets one.
  trace_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_request_logs_created_at ON request_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_logs_api_key_id
  ON request_logs (api_key_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  tier TEXT NOT NULL DEFAULT 'basic' CHECK (tier IN ('basic', 'standard', 'premium')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL UNIQUE,
  provider TEXT,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_models_created_at ON models (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_models_enabled ON models (enabled);

CREATE TABLE IF NOT EXISTS model_tier_grants (
  model_id TEXT NOT NULL REFERENCES models (model_id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  allowed INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (model_id, tier)
);

CREATE INDEX IF NOT EXISTS idx_model_tier_grants_tier ON model_tier_grants (tier, allowed);

CREATE TABLE IF NOT EXISTS model_routes (
  id TEXT PRIMARY KEY,
  public_model_id TEXT NOT NULL,
  public_model_id_lower TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  description TEXT,
  system_prompt TEXT,
  strategy TEXT NOT NULL DEFAULT 'failover'
    CHECK (strategy IN ('failover', 'round-robin', 'weighted')),
  enabled INTEGER NOT NULL DEFAULT 1,
  max_attempts INTEGER NOT NULL DEFAULT 2 CHECK (max_attempts BETWEEN 1 AND 5),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_routes_created_at ON model_routes (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_model_routes_enabled ON model_routes (enabled);

CREATE TABLE IF NOT EXISTS model_route_targets (
  id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL REFERENCES model_routes (id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  upstream_model_id TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_model_route_targets_route
  ON model_route_targets (route_id, position);
CREATE INDEX IF NOT EXISTS idx_model_route_targets_provider
  ON model_route_targets (provider_id);

CREATE TABLE IF NOT EXISTS model_route_state (
  route_id TEXT NOT NULL REFERENCES model_routes (id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES model_route_targets (id) ON DELETE CASCADE,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_failure_at INTEGER,
  last_success_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (route_id, target_id)
);

CREATE TABLE IF NOT EXISTS model_route_cursor (
  route_id TEXT NOT NULL REFERENCES model_routes (id) ON DELETE CASCADE,
  protocol TEXT NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
  cursor INTEGER NOT NULL DEFAULT 0,
  state TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (route_id, protocol)
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  user_agent TEXT,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS captcha_challenges (
  id TEXT PRIMARY KEY,
  answer_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_captcha_challenges_expires_at ON captcha_challenges (expires_at);

-- C-EGRESS: airports (one subscription each) and the nodes they carry.
CREATE TABLE IF NOT EXISTS airports (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subscription_url_enc TEXT NOT NULL,
  subscription_url_hint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  auto_sync INTEGER NOT NULL DEFAULT 1,
  sync_interval_min INTEGER NOT NULL DEFAULT 360
    CHECK (sync_interval_min BETWEEN 15 AND 10080),
  last_sync_at INTEGER,
  last_sync_status TEXT
    CHECK (last_sync_status IN ('ok', 'failed', 'partial') OR last_sync_status IS NULL),
  last_sync_error TEXT,
  last_sync_run_id TEXT,
  node_count INTEGER NOT NULL DEFAULT 0,
  traffic_upload_bytes INTEGER,
  traffic_download_bytes INTEGER,
  traffic_total_bytes INTEGER,
  subscription_expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Case-insensitive uniqueness is the one and only rule (C-EGRESS P0-1): no derived
-- name_lower column. SQLite folds ASCII only, which is all an airport name needs; a
-- later "tidy up" to LOWER(name) would let two rows that differ by case coexist.
CREATE UNIQUE INDEX IF NOT EXISTS idx_airports_name ON airports (name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_airports_sync_due ON airports (enabled, auto_sync, last_sync_at);

CREATE TABLE IF NOT EXISTS airport_nodes (
  id TEXT PRIMARY KEY,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  group_name TEXT,
  protocol TEXT NOT NULL,
  server TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  transport TEXT,
  security TEXT,
  sni TEXT,
  credential_enc TEXT,
  credential_hint TEXT,
  params_json TEXT,
  core_name TEXT,
  fingerprint TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'subscription'
    CHECK (source IN ('subscription', 'manual')),
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown', 'ok', 'degraded', 'failing', 'unsupported')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_latency_ms INTEGER,
  last_checked_at INTEGER,
  last_ok_at INTEGER,
  last_error TEXT,
  last_probe_source TEXT
    CHECK (last_probe_source IN ('builtin', 'core', 'manual', 'traffic', 'patrol')
           OR last_probe_source IS NULL),
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  missing_since INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (airport_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_airport_nodes_pool
  ON airport_nodes (airport_id, enabled, position, id);
CREATE INDEX IF NOT EXISTS idx_airport_nodes_health
  ON airport_nodes (airport_id, health, cooldown_until);
CREATE INDEX IF NOT EXISTS idx_airport_nodes_patrol
  ON airport_nodes (enabled, last_checked_at);
-- mihomo refuses a whole configuration when two proxies share a name, so a collision
-- here would take every core node down at once: the database is the last gate.
CREATE UNIQUE INDEX IF NOT EXISTS idx_airport_nodes_core_name
  ON airport_nodes (core_name) WHERE core_name IS NOT NULL;

CREATE TABLE IF NOT EXISTS airport_sync_runs (
  id TEXT PRIMARY KEY,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed', 'partial')),
  mode TEXT NOT NULL CHECK (mode IN ('dry-run', 'apply')),
  added INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  actor TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_airport_sync_runs_airport
  ON airport_sync_runs (airport_id, started_at DESC);

CREATE TABLE IF NOT EXISTS airport_cursor (
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  state TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (airport_id, scope)
);

CREATE TABLE IF NOT EXISTS provider_egress (
  provider_id TEXT PRIMARY KEY REFERENCES providers (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'direct' CHECK (mode IN ('direct', 'airport')),
  strategy TEXT NOT NULL DEFAULT 'round-robin'
    CHECK (strategy IN ('failover', 'round-robin', 'random')),
  pinned_node_id TEXT REFERENCES airport_nodes (id) ON DELETE SET NULL,
  allow_direct_fallback INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_egress_airports (
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, airport_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_egress_airports_airport
  ON provider_egress_airports (airport_id);
`.trim() +
  // The media capability plane is a parallel set of tables; its DDL lives in its own file.
  '\n\n' +
  MEDIA_SCHEMA_DDL +
  '\n' +
  SKILL_INSTALL_SCHEMA_DDL +
  '\n\n' +
  AGENT_SCHEMA_DDL +
  // Subscription & billing: five tables plus the idempotent default plan catalogue.
  '\n\n' +
  BILLING_SCHEMA_DDL +
  '\n\n' +
  BILLING_SEED_SQL +
  // Platform skill library: seven tables in their own module (spec SK §6).
  '\n\n' +
  SKILL_SCHEMA_DDL +
  // Request forensics (C-TRACE): three tables in their own module (spec §6.1).
  '\n\n' +
  TRACE_SCHEMA_DDL;

/** One column that must exist on an already-deployed table. */
export interface AdditiveColumn {
  /** Table that owns the column. Never user input: it is interpolated into DDL. */
  table: string;
  /** Column name to probe for before altering. */
  column: string;
  /** Full column definition appended after `ADD COLUMN`. */
  definition: string;
}

/**
 * Columns added to tables that older databases already contain.
 *
 * Declared once, applied by {@link applyAdditiveColumnMigrations}. A fresh database
 * already has them through {@link SCHEMA_DDL}, so the probe finds them and the
 * `ALTER` is skipped - which is exactly the behaviour that keeps a restart quiet.
 */
export const ADDITIVE_COLUMNS: readonly AdditiveColumn[] = [
  {
    table: 'users',
    // Existing rows have no tier: the DEFAULT backfills them to 'basic', which is the
    // documented plan of every account that predates the column.
    column: 'tier',
    definition:
      "tier TEXT NOT NULL DEFAULT 'basic' " +
      "CHECK (tier IN ('basic', 'standard', 'premium'))",
  },
  {
    table: 'api_keys',
    // NULL = system-level key: not bound to an account, so it is never tier-limited.
    column: 'owner_user_id',
    definition: 'owner_user_id TEXT',
  },
  // C-ROUTE-CORE: the relay records which route (and which upstream model) served a
  // request, plus how many attempts it burned. All four are nullable on purpose: every
  // row written before routes existed has no route and no retry budget, and `NULL` says
  // exactly that instead of inventing a value.
  { table: 'request_logs', column: 'route_id', definition: 'route_id TEXT' },
  { table: 'request_logs', column: 'route_model', definition: 'route_model TEXT' },
  { table: 'request_logs', column: 'upstream_model', definition: 'upstream_model TEXT' },
  { table: 'request_logs', column: 'attempts', definition: 'attempts INTEGER' },
  // C-CRED-POOL: a provider now owns a pool of credentials (`provider_credentials`).
  {
    table: 'providers',
    column: 'key_strategy',
    definition:
      "key_strategy TEXT NOT NULL DEFAULT 'round-robin' " +
      "CHECK (key_strategy IN ('failover', 'round-robin', 'random'))",
  },
  {
    table: 'providers',
    column: 'key_max_attempts',
    definition: 'key_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10)',
  },
  { table: 'providers', column: 'key_cursor', definition: 'key_cursor INTEGER NOT NULL DEFAULT 0' },
  // Which pool credential served (or last tried) a request, and how many upstream
  // calls it took; NULL on rows written before pools existed.
  { table: 'request_logs', column: 'credential_id', definition: 'credential_id TEXT' },
  {
    table: 'request_logs',
    column: 'credential_attempts',
    definition: 'credential_attempts INTEGER',
  },
  // C-CRED-OPS: key metadata and the background patrol. Every column defaults to the
  // pre-patrol behaviour, so an upgraded database serves exactly as before.
  { table: 'provider_credentials', column: 'note', definition: 'note TEXT' },
  { table: 'provider_credentials', column: 'expires_at', definition: 'expires_at INTEGER' },
  {
    table: 'provider_credentials',
    column: 'rpm_limit',
    definition:
      'rpm_limit INTEGER CHECK (rpm_limit IS NULL OR rpm_limit BETWEEN 1 AND 100000)',
  },
  {
    table: 'provider_credentials',
    column: 'patrol_invalid_streak',
    definition: 'patrol_invalid_streak INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'providers',
    column: 'patrol_enabled',
    definition: 'patrol_enabled INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'providers',
    column: 'patrol_interval_min',
    definition:
      'patrol_interval_min INTEGER NOT NULL DEFAULT 30 ' +
      'CHECK (patrol_interval_min BETWEEN 5 AND 1440)',
  },
  {
    table: 'providers',
    column: 'auto_disable_after',
    definition:
      'auto_disable_after INTEGER NOT NULL DEFAULT 0 CHECK (auto_disable_after BETWEEN 0 AND 20)',
  },
  { table: 'providers', column: 'patrol_last_run_at', definition: 'patrol_last_run_at INTEGER' },
  { table: 'providers', column: 'patrol_last_summary', definition: 'patrol_last_summary TEXT' },
  // Webhook alerts: the last pool level that was *notified*, when, and how many deliveries
  // for the current level failed in a row. Defaults mean "never alerted".
  {
    table: 'providers',
    column: 'alert_level',
    definition: "alert_level TEXT NOT NULL DEFAULT 'ok'",
  },
  { table: 'providers', column: 'alert_notified_at', definition: 'alert_notified_at INTEGER' },
  {
    table: 'providers',
    column: 'alert_failures',
    definition: 'alert_failures INTEGER NOT NULL DEFAULT 0',
  },
  // C-EGRESS: which egress node carried a request, and how many node attempts it took.
  // All four are nullable on purpose: `NULL` says "direct / no such concept" instead of
  // inventing a sentinel, exactly like the four route columns above.
  { table: 'request_logs', column: 'egress_airport_id', definition: 'egress_airport_id TEXT' },
  { table: 'request_logs', column: 'egress_node_id', definition: 'egress_node_id TEXT' },
  { table: 'request_logs', column: 'egress_node_name', definition: 'egress_node_name TEXT' },
  { table: 'request_logs', column: 'egress_attempts', definition: 'egress_attempts INTEGER' },
  // Media capability plane: which capability / upstream / job / asset / account a call
  // belongs to, and the quota units it consumed. NULL on an older row: for the first five
  // that reads as "not a media call", for `capability_units` as "not reported".
  ...MEDIA_ADDITIVE_COLUMNS,
  // C-TRACE: the forensic trace of this request. Nullable on purpose - NULL reads as
  // "not captured" (capture off, sampled out, or an older row), which the console
  // renders differently from "nothing happened" (spec §5.7).
  { table: 'request_logs', column: 'trace_id', definition: 'trace_id TEXT' },
  // Agent layer: which augmentations a request carried (`r1g2m3`); NULL = none.
  ...AGENT_ADDITIVE_COLUMNS,
  ...BILLING_ADDITIVE_COLUMNS,
  // Empty today: the skill library adds no column of its own (spec SK P1-5).
  ...SKILL_ADDITIVE_COLUMNS,
];

/**
 * Indexes that reference an {@link AdditiveColumn}.
 *
 * They cannot live in {@link SCHEMA_DDL}: on a legacy database that string runs
 * *before* the `ALTER TABLE`, and `CREATE INDEX ... ON users (tier)` would fail with
 * "no such column" and abort the boot. Each entry names the table it depends on, so a
 * partially created database can skip it instead of failing on "no such table".
 */
const ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [
  {
    table: 'users',
    sql: 'CREATE INDEX IF NOT EXISTS idx_users_tier ON users (tier)',
  },
  {
    table: 'request_logs',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_request_logs_route_id ' +
      'ON request_logs (route_id, created_at DESC)',
  },
  {
    // Per-credential usage statistics scan a credential's recent log rows.
    table: 'request_logs',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_request_logs_credential ' +
      'ON request_logs (credential_id, created_at DESC)',
  },
  {
    table: 'provider_credentials',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_provider_credentials_expires ' +
      'ON provider_credentials (provider_id, expires_at)',
  },
  {
    // The log console filters by egress airport once the feature is in use.
    table: 'request_logs',
    sql:
      'CREATE INDEX IF NOT EXISTS idx_request_logs_egress_airport ' +
      'ON request_logs (egress_airport_id, created_at DESC)',
  },
  ...MEDIA_ADDITIVE_COLUMN_INDEXES,
  ...AGENT_ADDITIVE_COLUMN_INDEXES,
  ...BILLING_ADDITIVE_COLUMN_INDEXES,
  {
    // Reaching one request's evidence from its log row is the whole point of the column.
    table: 'request_logs',
    sql: 'CREATE INDEX IF NOT EXISTS idx_request_logs_trace ON request_logs (trace_id)',
  },
  ...SKILL_ADDITIVE_COLUMN_INDEXES,
];

/**
 * True when `table` exists in this database.
 *
 * {@link SCHEMA_DDL} creates every table on the boot path, but the migration is also
 * applied to partial fixtures and to databases a previous release left half-created.
 * Probing first keeps such a caller from aborting on "no such table" before it reaches
 * the columns that *can* be added.
 */
function tableExists(table: string, db: SqliteDatabase): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  return row !== undefined;
}

/**
 * True when `table` already has a `column`.
 *
 * `PRAGMA table_info` is the only portable way to ask SQLite; `ADD COLUMN IF NOT
 * EXISTS` does not exist. Both identifiers come from {@link ADDITIVE_COLUMNS}, never
 * from a request, and a missing table simply reports "no such column".
 */
export function columnExists(table: string, column: string, db: SqliteDatabase = getDb()): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return rows.some((row) => String(row.name) === column);
}

/**
 * Bring an existing database up to the current schema by adding {@link
 * ADDITIVE_COLUMNS} that are still missing.
 *
 * Idempotent: a second run probes, finds every column and applies nothing. Safe to
 * call on every boot; never drops or rewrites existing rows. A table that does not
 * exist yet is skipped instead of raising "no such table": {@link SCHEMA_DDL} runs
 * first on the boot path, so that case only means a partial database, and the next
 * boot finishes the job.
 *
 * @returns the `table.column` pairs that were actually added (empty on a warm boot).
 */
export function applyAdditiveColumnMigrations(db: SqliteDatabase): string[] {
  const applied: string[] = [];
  for (const entry of ADDITIVE_COLUMNS) {
    if (!tableExists(entry.table, db)) continue;
    if (columnExists(entry.table, entry.column, db)) continue;
    db.exec(`ALTER TABLE ${entry.table} ADD COLUMN ${entry.definition}`);
    applied.push(`${entry.table}.${entry.column}`);
  }
  // Runs after the ALTERs either way, so an index only needs its column to exist.
  for (const index of ADDITIVE_COLUMN_INDEXES) {
    if (!tableExists(index.table, db)) continue;
    db.exec(index.sql);
  }
  return applied;
}

/**
 * Load `node:sqlite` without a static ESM import, so that a missing module turns
 * into the actionable {@link NODE_SQLITE_HINT} instead of a bundler/runtime crash.
 *
 * `injected` exists purely for tests (pass `{}` to simulate an unsupported Node).
 */
export function loadSqliteModule(injected?: unknown): SqliteModule {
  let resolved: unknown = injected;
  if (resolved === undefined) {
    const runtime = process as NodeJS.Process & {
      getBuiltinModule?: (id: string) => unknown;
    };
    if (typeof runtime.getBuiltinModule === 'function') {
      try {
        resolved = runtime.getBuiltinModule('node:sqlite');
      } catch {
        resolved = undefined;
      }
    }
    if (resolved === undefined) {
      // Fallback for CJS bundles / older runtimes.
      const req = (globalThis as { require?: (id: string) => unknown }).require;
      if (typeof req === 'function') {
        try {
          resolved = req('node:sqlite');
        } catch {
          resolved = undefined;
        }
      }
    }
  }
  const DatabaseSync = (resolved as { DatabaseSync?: unknown } | undefined)?.DatabaseSync;
  if (typeof DatabaseSync !== 'function') {
    throw new SqliteUnavailableError();
  }
  return { DatabaseSync: DatabaseSync as SqliteModule['DatabaseSync'] };
}

/** `:memory:` stays untouched; everything else becomes an absolute path. */
export function resolveDatabaseFile(location: string = getDatabasePath()): string {
  if (location === ':memory:' || location.startsWith('file:')) return location;
  return path.isAbsolute(location) ? location : path.resolve(process.cwd(), location);
}

const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA busy_timeout = 5000',
  'PRAGMA foreign_keys = ON',
];

let cached: { file: string; db: SqliteDatabase } | null = null;

function ensureDirectory(file: string): void {
  if (file === ':memory:' || file.startsWith('file:')) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function migrate(db: SqliteDatabase): void {
  for (const pragma of PRAGMAS) {
    try {
      db.exec(pragma);
    } catch {
      // WAL is unavailable on some filesystems (network shares, read-only mounts);
      // the database still works with the default journal mode.
    }
  }
  db.exec(SCHEMA_DDL);
  // Must run after the DDL: on a legacy database the tables already exist (so the
  // CREATE TABLE statements are no-ops) and only the new columns are missing.
  applyAdditiveColumnMigrations(db);
  // Needs `provider_credentials` and the new `providers` columns, hence after both.
  migrateLegacyProviderKeys(db);
}

/**
 * Singleton database handle bound to `DATABASE_PATH`.
 * The directory is created on demand and the schema is applied idempotently.
 */
export function getDb(location?: string): SqliteDatabase {
  const file = resolveDatabaseFile(location);
  if (cached && cached.file === file) return cached.db;
  if (cached) {
    try {
      cached.db.close();
    } catch {
      // ignore: the old handle may already be closed
    }
    cached = null;
  }
  ensureDirectory(file);
  const { DatabaseSync } = loadSqliteModule();
  const db = new DatabaseSync(file);
  try {
    migrate(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // ignore
    }
    throw error;
  }
  cached = { file, db };
  return db;
}

/** Close the cached connection (used by tests and graceful shutdown). */
export function closeDb(): void {
  if (!cached) return;
  try {
    cached.db.close();
  } finally {
    cached = null;
  }
}

/** Test hook: drop the cached handle so the next call re-reads DATABASE_PATH. */
export function resetDbForTests(): void {
  closeDb();
}

const statementCache = new WeakMap<SqliteDatabase, Map<string, SqliteStatement>>();

function prepare(db: SqliteDatabase, sql: string): SqliteStatement {
  let perDb = statementCache.get(db);
  if (!perDb) {
    perDb = new Map();
    statementCache.set(db, perDb);
  }
  let statement = perDb.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    perDb.set(sql, statement);
  }
  return statement;
}

export function queryAll<T = Record<string, SqliteValue>>(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): T[] {
  return prepare(db, sql).all(...params) as unknown as T[];
}

export function queryOne<T = Record<string, SqliteValue>>(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): T | undefined {
  return prepare(db, sql).get(...params) as unknown as T | undefined;
}

export function execute(
  sql: string,
  params: SqliteValue[] = [],
  db: SqliteDatabase = getDb(),
): { changes: number; lastInsertRowid: number } {
  const result = prepare(db, sql).run(...params);
  return {
    changes: Number(result.changes),
    lastInsertRowid: Number(result.lastInsertRowid),
  };
}

/** Guard for writing `undefined` into a nullable column. */
export function nullable<T>(value: T | undefined | null): T | null {
  return value === undefined ? null : value;
}

/** Depth of {@link withTransaction} per open handle, so nesting does not re-BEGIN. */
const transactionDepth = new WeakMap<SqliteDatabase, number>();

/**
 * Run `work` inside one database transaction.
 *
 * Needed wherever several statements must land together - creating a route writes the
 * route row, replaces its whole target pool and syncs the `models` catalog row, and a
 * half-applied version of that is a route pointing at a pool that is not there yet.
 *
 * `node:sqlite` is synchronous and this gateway is a single process, so no other
 * statement can interleave between `BEGIN` and `COMMIT`; the only thing left to handle
 * is nesting, which reuses the outer transaction instead of opening a second one
 * (SQLite has no nested `BEGIN`).
 *
 * @throws whatever `work` throws, after rolling the transaction back.
 */
export function withTransaction<T>(work: () => T, db: SqliteDatabase = getDb()): T {
  const depth = transactionDepth.get(db) ?? 0;
  if (depth > 0) return work();
  db.exec('BEGIN IMMEDIATE');
  transactionDepth.set(db, 1);
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore: a failed ROLLBACK must not mask the error that caused it
    }
    throw error;
  } finally {
    transactionDepth.set(db, 0);
  }
}
