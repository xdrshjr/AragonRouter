/**
 * DDL of the platform skill library (spec SK §6): seven tables, nothing else.
 *
 * Concatenated into `SCHEMA_DDL` right after `AGENT_SCHEMA_DDL` (the same shape the media and
 * billing planes use), so a fresh database gets them on boot. Both additive arrays are empty
 * on purpose: the only new column of this round, `agent_user_prefs.skill_use`, belongs to the
 * agent schema and is declared there (spec SK P1-5).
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
  PRIMARY KEY (day, skill_id, source)
);
CREATE INDEX IF NOT EXISTS idx_skill_usage_daily_day ON skill_usage_daily (day);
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
];

export const SKILL_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [];
