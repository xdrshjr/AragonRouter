/**
 * DDL of the platform skill library (spec SK §6): eight tables.
 *
 * Concatenated into `SCHEMA_DDL` right after `AGENT_SCHEMA_DDL` (the same shape the media and
 * billing planes use), so a fresh database gets them on boot. `skill_fetch_events` is the one
 * table of the efficacy round (spec E §7.1): it exists only to attribute a later full-text pull
 * to the injection that preceded it, and the maintenance beat deletes it again after 3 days.
 *
 * The library round's one new column, `agent_user_prefs.skill_use`, belongs to the agent schema
 * and is declared there (spec SK P1-5). Every column of the efficacy round appears BOTH in the
 * CREATE TABLE body below and in `SKILL_ADDITIVE_COLUMNS`, because a column that lives in only
 * one of the two is a database that differs between a fresh boot and an upgrade.
 * `SKILL_ADDITIVE_COLUMN_INDEXES` stays empty: none of these columns is indexed.
 *
 * Kept apart from `db.ts` on purpose and it must never import it: `db.ts` splices these
 * strings into its own boot sequence, so an import the other way would be a cycle.
 */

export const SKILL_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS platform_skills (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user', 'platform')),
  owner_user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 2 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  when_to_use TEXT NOT NULL DEFAULT '' CHECK (length(when_to_use) <= 300),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  frontmatter_json TEXT NOT NULL DEFAULT '{}',
  license TEXT CHECK (license IS NULL OR length(license) <= 80),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  share_state TEXT NOT NULL DEFAULT 'none'
    CHECK (share_state IN ('none', 'offered', 'adopted', 'rejected')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  models_json TEXT,
  tiers_json TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'upload', 'url', 'bundle', 'seed', 'adopted')),
  source_url TEXT CHECK (source_url IS NULL OR length(source_url) <= 2048),
  revision INTEGER NOT NULL DEFAULT 1,
  fingerprint TEXT NOT NULL,
  vec TEXT,
  bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  served_count INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  -- Efficacy round (spec E §4.2): the two human counters and the review flag. The flag has
  -- exactly two exits (a content update, and the reviewCleared verb), never a third.
  helped_count INTEGER NOT NULL DEFAULT 0,
  misleading_count INTEGER NOT NULL DEFAULT 0,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  created_by TEXT NOT NULL,
  published_by TEXT,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK ((scope = 'platform') = (owner_user_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_skills_slug
  ON platform_skills (scope, ifnull(owner_user_id, ''), slug COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_platform_skills_owner
  ON platform_skills (owner_user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_skills_scope
  ON platform_skills (scope, status, enabled);

CREATE TABLE IF NOT EXISTS skill_revisions (
  skill_id TEXT NOT NULL REFERENCES platform_skills (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  when_to_use TEXT NOT NULL,
  body TEXT NOT NULL,
  frontmatter_json TEXT NOT NULL DEFAULT '{}',
  tags_json TEXT NOT NULL DEFAULT '[]',
  models_json TEXT,
  tiers_json TEXT,
  actor TEXT NOT NULL CHECK (actor IN ('owner', 'admin', 'import', 'agent', 'restore')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (skill_id, revision)
);

CREATE TABLE IF NOT EXISTS skill_files (
  skill_id TEXT NOT NULL REFERENCES platform_skills (id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 200),
  content TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (skill_id, path)
);

CREATE TABLE IF NOT EXISTS skill_events (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  skill_id TEXT,
  slug TEXT,
  scope TEXT,
  kind TEXT NOT NULL,
  status TEXT,
  actor_user_id TEXT,
  actor_role TEXT,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_skill_events_skill ON skill_events (skill_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_events_at ON skill_events (at DESC);

CREATE TABLE IF NOT EXISTS skill_share_links (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES platform_skills (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  token_hint TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 1000),
  uses INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_share_links_hash ON skill_share_links (token_hash);

CREATE TABLE IF NOT EXISTS skill_import_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  url_host TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL
    CHECK (status IN ('queued', 'fetching', 'compiling', 'succeeded', 'failed', 'cancelled')),
  source_chars INTEGER NOT NULL DEFAULT 0,
  fetched_bytes INTEGER NOT NULL DEFAULT 0,
  content_type TEXT,
  draft_json TEXT,
  model_label TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  error_code TEXT,
  error_message TEXT CHECK (error_message IS NULL OR length(error_message) <= 300),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  applied_skill_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_skill_import_jobs_user
  ON skill_import_jobs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skill_usage_daily (
  day TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'card',
  hints INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL DEFAULT 0,
  unmet INTEGER NOT NULL DEFAULT 0,
  -- Only source = 'outcome' rows carry these two: written by the idempotent rollup in
  -- outcomes.ts, never incremented by the hot path (spec E §4.1.3).
  escalated INTEGER NOT NULL DEFAULT 0,
  continued INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, skill_id, source)
);
CREATE INDEX IF NOT EXISTS idx_skill_usage_daily_day ON skill_usage_daily (day);

-- Attribution trace of one full-text pull (spec E §4.1.1). Deliberately no foreign key and no
-- user id: an event outlives the skill it describes, and attribution needs a key, not a person.
-- Three-day TTL, because api_key_id is the only identifying column in this table.
CREATE TABLE IF NOT EXISTS skill_fetch_events (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  skill_id TEXT NOT NULL,
  api_key_id TEXT,
  etag_hit INTEGER NOT NULL DEFAULT 0 CHECK (etag_hit IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_skill_fetch_events_at ON skill_fetch_events (at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_fetch_events_lookup
  ON skill_fetch_events (skill_id, api_key_id, at DESC);

-- The rollup reads injections by kind and time window, then expands their JSON. Safe in this
-- string: kind and created_at are base columns of agent_runs on every database, unlike
-- the promoted-gene index, which lives in AGENT_ADDITIVE_COLUMN_INDEXES (spec E R-02).
CREATE INDEX IF NOT EXISTS idx_agent_runs_kind_created ON agent_runs (kind, created_at DESC);
`.trim();

/** Mirror of `AdditiveColumn` in `db.ts`, declared locally to keep this file import-free. */
interface AdditiveColumn {
  table: string;
  column: string;
  definition: string;
}

export const SKILL_ADDITIVE_COLUMNS: readonly AdditiveColumn[] = [
  // `applied_skill_id` (R2-16): which skill this import job produced. Deliberately no foreign
  // key: the job row outlives a deleted skill (30-day retention).
  { table: 'skill_import_jobs', column: 'applied_skill_id', definition: 'applied_skill_id TEXT' },
  // Efficacy round (spec E §7.2), same two-place discipline as `agent_user_prefs.skill_use`:
  // the CREATE TABLE above serves a new database, these rows serve the ones that already exist.
  { table: 'skill_usage_daily', column: 'escalated', definition: 'escalated INTEGER NOT NULL DEFAULT 0' },
  { table: 'skill_usage_daily', column: 'continued', definition: 'continued INTEGER NOT NULL DEFAULT 0' },
  { table: 'platform_skills', column: 'helped_count', definition: 'helped_count INTEGER NOT NULL DEFAULT 0' },
  {
    table: 'platform_skills',
    column: 'misleading_count',
    definition: 'misleading_count INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'platform_skills',
    column: 'needs_review',
    definition: 'needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1))',
  },
];

export const SKILL_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [];
