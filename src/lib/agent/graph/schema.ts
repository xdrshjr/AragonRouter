/**
 * DDL of the graph workflow layer (spec GW §5): eight tables.
 *
 * Spliced into `SCHEMA_DDL` right after the skill library, so a fresh database gets them on
 * boot and an upgraded one gets them from the same idempotent pass. The one new column,
 * `agent_user_prefs.graph_use`, belongs to the agent schema and is declared there - both in
 * the CREATE TABLE body and in `AGENT_ADDITIVE_COLUMNS`, because a column that lives in only
 * one of the two is a database that differs between a fresh boot and an upgrade.
 *
 * Deliberate omissions, each one a decision rather than an oversight:
 *  - `graph_runs.workflow_id` and `graph_events.workflow_id` carry **no foreign key**: a run
 *    and its events outlive the graph they describe, and deleting a graph must not erase the
 *    audit trail that explains what it did.
 *  - `graph_usage_daily` has **no `user_id` and no conversation key**: erasing a member's data
 *    never has to touch it, which is why it can be aggregated once and kept for 180 days.
 *  - no table stores conversation content: ids, scores, enums and timings only.
 *
 * Kept apart from `db.ts` on purpose and it must never import it: `db.ts` splices these
 * strings into its own boot sequence, so an import the other way would be a cycle.
 */

export const GRAPH_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS graph_workflows (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user', 'platform')),
  owner_user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 2 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 400),
  definition_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  models_json TEXT,
  tiers_json TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  trigger_count INTEGER NOT NULL DEFAULT 0,
  run_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  abandoned_count INTEGER NOT NULL DEFAULT 0,
  last_triggered_at INTEGER,
  created_by TEXT NOT NULL,
  published_by TEXT,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK ((scope = 'platform') = (owner_user_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_graph_workflows_slug
  ON graph_workflows (scope, ifnull(owner_user_id, ''), slug COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_graph_workflows_owner
  ON graph_workflows (owner_user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_workflows_scope
  ON graph_workflows (scope, status, enabled);

CREATE TABLE IF NOT EXISTS graph_revisions (
  workflow_id TEXT NOT NULL REFERENCES graph_workflows (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  triggers_json TEXT NOT NULL DEFAULT '[]',
  actor TEXT NOT NULL CHECK (actor IN ('owner', 'admin', 'import', 'agent', 'restore')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, revision)
);

CREATE TABLE IF NOT EXISTS graph_triggers (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES graph_workflows (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('keyword', 'scenario')),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 120),
  weight INTEGER NOT NULL DEFAULT 50 CHECK (weight BETWEEN 1 AND 100),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_graph_triggers_workflow
  ON graph_triggers (workflow_id, position);

CREATE TABLE IF NOT EXISTS graph_runs (
  id TEXT PRIMARY KEY,
  -- Deliberately no foreign key: a run outlives the graph it describes.
  workflow_id TEXT NOT NULL,
  workflow_revision INTEGER NOT NULL DEFAULT 1,
  conversation_key TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  api_key_id TEXT,
  model_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'completed', 'abandoned', 'failed')),
  current_node_id TEXT NOT NULL,
  steps_done INTEGER NOT NULL DEFAULT 0 CHECK (steps_done >= 0),
  turns_in_node INTEGER NOT NULL DEFAULT 0 CHECK (turns_in_node >= 0),
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  end_reason TEXT
    CHECK (end_reason IS NULL OR end_reason IN ('capped', 'stale', 'stuck', 'user', 'superseded', 'error'))
);
-- The single-flight invariant (EA's graphRunRegistry, landed in the database): one live run
-- per conversation per graph. Inserting a second one is refused here, which is exactly why
-- claimRun() converges the previous run before it inserts (spec GW §2.7.1).
CREATE UNIQUE INDEX IF NOT EXISTS idx_graph_runs_live
  ON graph_runs (conversation_key, workflow_id)
  WHERE status IN ('pending', 'active');
CREATE INDEX IF NOT EXISTS idx_graph_runs_user ON graph_runs (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_runs_workflow ON graph_runs (workflow_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_runs_status ON graph_runs (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS graph_run_steps (
  run_id TEXT NOT NULL REFERENCES graph_runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  node_id TEXT NOT NULL,
  entered_at INTEGER NOT NULL,
  left_at INTEGER,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('ok', 'blocked', 'skipped', 'timeout', 'deviated')),
  reported_by TEXT CHECK (reported_by IS NULL OR reported_by IN ('client', 'inspector')),
  edge_id TEXT,
  latency_ms INTEGER,
  PRIMARY KEY (run_id, seq)
);
-- Idempotent reports: the same (run, node, outcome) from the same client is one row, not three
-- (AC-GW-27). The partial index is what lets the second write find the first one.
CREATE UNIQUE INDEX IF NOT EXISTS idx_graph_run_steps_outcome
  ON graph_run_steps (run_id, node_id, outcome)
  WHERE outcome IS NOT NULL;

CREATE TABLE IF NOT EXISTS graph_events (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  -- No foreign keys, by design: the audit stream outlives the rows it talks about.
  workflow_id TEXT,
  run_id TEXT,
  node_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  actor TEXT
);
CREATE INDEX IF NOT EXISTS idx_graph_events_workflow ON graph_events (workflow_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_events_run ON graph_events (run_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_events_at ON graph_events (at DESC);

CREATE TABLE IF NOT EXISTS graph_plan_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  intent TEXT NOT NULL CHECK (length(intent) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  draft_json TEXT,
  model_label TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  error_code TEXT,
  error_message TEXT CHECK (error_message IS NULL OR length(error_message) <= 300),
  applied_workflow_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_graph_plan_jobs_user ON graph_plan_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_graph_plan_jobs_status ON graph_plan_jobs (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS graph_usage_daily (
  day TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',
  nominated INTEGER NOT NULL DEFAULT 0,
  triggered INTEGER NOT NULL DEFAULT 0,
  injected INTEGER NOT NULL DEFAULT 0,
  advanced INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  abandoned INTEGER NOT NULL DEFAULT 0,
  unmet INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, workflow_id, source)
);
CREATE INDEX IF NOT EXISTS idx_graph_usage_daily_day ON graph_usage_daily (day);
`.trim();

/** Mirror of `AgentAdditiveColumn`, declared locally to keep this module import-free. */
interface GraphAdditiveColumn {
  table: string;
  column: string;
  definition: string;
}

/**
 * Graph-side additive columns. Intentionally empty: every column of this round lives in a
 * table that this DDL creates, so an upgrade path and a fresh boot cannot diverge. The one
 * column added to a pre-existing table (`agent_user_prefs.graph_use`) is declared in
 * `src/lib/agent/schema.ts`, next to the table it belongs to (spec SK P1-5 discipline).
 */
export const GRAPH_ADDITIVE_COLUMNS: readonly GraphAdditiveColumn[] = [];

/** Indexes over a column that only exists after an `ALTER`; also intentionally empty. */
export const GRAPH_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [];
