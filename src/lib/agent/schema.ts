/**
 * Schema of the agent layer (spec 8.2).
 *
 * Kept apart from `db.ts` on purpose and it must never import it: `db.ts` splices these
 * strings into its own boot sequence, so an import the other way would be a cycle.
 * Everything here is idempotent (`IF NOT EXISTS`). Times are epoch ms, booleans 0/1.
 */
export { GRAPH_SCHEMA_DDL } from '@/lib/agent/graph/schema';
import { GRAPH_SCHEMA_DDL } from '@/lib/agent/graph/schema';

export const AGENT_SCHEMA_DDL_BASE = `
CREATE TABLE IF NOT EXISTS agent_model_policies (
  model_id_lower TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  reflection INTEGER NOT NULL DEFAULT 0 CHECK (reflection IN (0, 1)),
  gene INTEGER NOT NULL DEFAULT 0 CHECK (gene IN (0, 1)),
  memory INTEGER NOT NULL DEFAULT 0 CHECK (memory IN (0, 1)),
  fast_override_json TEXT,
  reflection_every INTEGER CHECK (reflection_every IS NULL OR reflection_every BETWEEN 1 AND 20),
  focus TEXT CHECK (focus IS NULL OR length(focus) <= 500),
  placement TEXT CHECK (placement IS NULL OR placement IN ('tail', 'system')),
  note TEXT NOT NULL DEFAULT '',
  -- C-TRACE: per-model capture override; NULL and 'inherit' both mean the global mode.
  trace_capture TEXT CHECK (trace_capture IS NULL OR trace_capture IN ('inherit', 'off', 'meta', 'full')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_tier_grants (
  feature TEXT NOT NULL CHECK (feature IN ('reflection', 'gene', 'memory')),
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  allowed INTEGER NOT NULL DEFAULT 1 CHECK (allowed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (feature, tier)
);

CREATE TABLE IF NOT EXISTS agent_user_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  reflection INTEGER NOT NULL DEFAULT 1 CHECK (reflection IN (0, 1)),
  gene_use INTEGER NOT NULL DEFAULT 1 CHECK (gene_use IN (0, 1)),
  memory_use INTEGER NOT NULL DEFAULT 1 CHECK (memory_use IN (0, 1)),
  gene_learning TEXT CHECK (gene_learning IS NULL OR gene_learning IN ('off', 'suggest', 'auto')),
  memory_learning TEXT CHECK (memory_learning IS NULL OR memory_learning IN ('off', 'suggest', 'auto')),
  explicit_commands INTEGER NOT NULL DEFAULT 1 CHECK (explicit_commands IN (0, 1)),
  disabled_by_admin INTEGER NOT NULL DEFAULT 0 CHECK (disabled_by_admin IN (0, 1)),
  disabled_reason TEXT,
  onboarded_at INTEGER,
  updated_at INTEGER NOT NULL,
  capability_hints INTEGER NOT NULL DEFAULT 1 CHECK (capability_hints IN (0, 1)),
  skill_use INTEGER NOT NULL DEFAULT 1 CHECK (skill_use IN (0, 1)),
  -- Graph workflows (spec GW §5): 'the member has not refused', not 'the feature is on'.
  graph_use INTEGER NOT NULL DEFAULT 1 CHECK (graph_use IN (0, 1))
);

CREATE TABLE IF NOT EXISTS agent_genes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL DEFAULT 'user' CHECK (scope_kind IN ('user', 'key')),
  scope_key TEXT,
  type TEXT NOT NULL CHECK (type IN ('knowledge', 'skill')),
  status TEXT NOT NULL CHECK (status IN ('candidate', 'published', 'archived', 'rejected')),
  trust TEXT NOT NULL DEFAULT 'human' CHECK (trust IN ('human', 'agent')),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  name TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  trigger_text TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  fingerprint TEXT NOT NULL,
  vec TEXT,
  served_count INTEGER NOT NULL DEFAULT 0,
  helped_count INTEGER NOT NULL DEFAULT 0,
  misleading_count INTEGER NOT NULL DEFAULT 0,
  reinforced_count INTEGER NOT NULL DEFAULT 0,
  last_served_at INTEGER,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  probation_until INTEGER,
  why TEXT,
  signal TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  -- Efficacy round (spec E §4.5): the skill a gene was promoted into. A one-way pointer on
  -- purpose - the reverse relation is the promoted event in skill_events, so deleting the
  -- skill never cascades into the member's gene.
  promoted_skill_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_genes_fingerprint
  ON agent_genes (user_id, scope_kind, ifnull(scope_key, ''), fingerprint)
  WHERE status IN ('candidate', 'published');
CREATE INDEX IF NOT EXISTS idx_agent_genes_user_status
  ON agent_genes (user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_gene_revisions (
  gene_id TEXT NOT NULL REFERENCES agent_genes (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  name TEXT NOT NULL,
  purpose TEXT NOT NULL,
  trigger_text TEXT NOT NULL,
  body TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('user', 'learner', 'maintenance')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (gene_id, revision)
);

CREATE TABLE IF NOT EXISTS agent_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL DEFAULT 'user' CHECK (scope_kind IN ('user', 'key')),
  scope_key TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  summary_derived INTEGER NOT NULL DEFAULT 0 CHECK (summary_derived IN (0, 1)),
  body TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  load TEXT NOT NULL DEFAULT 'auto' CHECK (load IN ('pinned', 'auto', 'manual')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected')),
  source TEXT NOT NULL CHECK (source IN ('user', 'agent', 'command', 'import')),
  fingerprint TEXT NOT NULL,
  vec TEXT,
  served_count INTEGER NOT NULL DEFAULT 0,
  last_served_at INTEGER,
  why TEXT,
  signal TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_memories_fingerprint
  ON agent_memories (user_id, scope_kind, ifnull(scope_key, ''), fingerprint)
  WHERE status IN ('active', 'pending');
CREATE INDEX IF NOT EXISTS idx_agent_memories_user_status
  ON agent_memories (user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  api_key_id TEXT,
  model_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('inject', 'reflection', 'learn', 'command', 'maintenance')),
  status TEXT NOT NULL CHECK (status IN
    ('ok', 'advice', 'empty', 'skipped', 'failed', 'dropped', 'timeout', 'invalid_output')),
  reason TEXT,
  fast_label TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER,
  conversation_key TEXT,
  turn INTEGER,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  -- C-TRACE: the request's forensic trace and the seq of this run's main span. No foreign
  -- key: evidence has to outlive the activity row it describes (spec §6.2).
  trace_id TEXT,
  trace_seq INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_user ON agent_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs (created_at DESC);

CREATE TABLE IF NOT EXISTS agent_usage_daily (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fast', 'learn')),
  calls INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, kind)
);

CREATE TABLE IF NOT EXISTS agent_effect_daily (
  day TEXT NOT NULL,
  model_id_lower TEXT NOT NULL,
  arm TEXT NOT NULL CHECK (arm IN ('treated', 'holdout')),
  requests INTEGER NOT NULL DEFAULT 0,
  conversations INTEGER NOT NULL DEFAULT 0,
  tool_results INTEGER NOT NULL DEFAULT 0,
  tool_errors INTEGER NOT NULL DEFAULT 0,
  repeat_calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model_id_lower, arm)
);

CREATE TABLE IF NOT EXISTS agent_org_guidance (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 800),
  tags_json TEXT NOT NULL DEFAULT '[]',
  models_json TEXT,
  tiers_json TEXT,
  always INTEGER NOT NULL DEFAULT 0 CHECK (always IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  fingerprint TEXT NOT NULL,
  vec TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  served_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_org_guidance_fingerprint ON agent_org_guidance (fingerprint);

CREATE TABLE IF NOT EXISTS agent_audit (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_user_id TEXT,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_agent_audit_target ON agent_audit (target_user_id, at DESC);

CREATE TABLE IF NOT EXISTS agent_capability_daily (
  day TEXT NOT NULL,
  capability TEXT NOT NULL,
  source TEXT NOT NULL,
  hints INTEGER NOT NULL DEFAULT 0,
  followed INTEGER NOT NULL DEFAULT 0,
  unmet INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, capability, source)
);
CREATE INDEX IF NOT EXISTS idx_agent_capability_daily_day ON agent_capability_daily (day);
`.trim();

/**
 * The agent schema plus the graph tables (spec GW §5).
 *
 * The graph DDL is spliced here rather than into `db.ts` so that the agent layer keeps owning
 * one boot string, exactly as the skill library does; `db.ts` still splices this whole module
 * into `SCHEMA_DDL` and still never sees a second import edge.
 */
export const AGENT_SCHEMA_DDL = `${AGENT_SCHEMA_DDL_BASE}\n\n${GRAPH_SCHEMA_DDL}`;

/** One column added to a table that older databases already contain. */
export interface AgentAdditiveColumn {
  table: string;
  column: string;
  definition: string;
}

export const AGENT_ADDITIVE_COLUMNS: readonly AgentAdditiveColumn[] = [
  { table: 'request_logs', column: 'agent_applied', definition: 'agent_applied TEXT' },
  {
    table: 'agent_model_policies',
    column: 'placement',
    definition:
      "placement TEXT CHECK (placement IS NULL OR placement IN ('tail', 'system'))",
  },
  {
    table: 'agent_user_prefs',
    column: 'capability_hints',
    definition: 'capability_hints INTEGER NOT NULL DEFAULT 1 CHECK (capability_hints IN (0, 1))',
  },
  {
    // Same shape as `capability_hints`: the DDL above serves a new database, this row the
    // databases that already exist (spec SK P1-5 - both places, never only one).
    table: 'agent_user_prefs',
    column: 'skill_use',
    definition: 'skill_use INTEGER NOT NULL DEFAULT 1 CHECK (skill_use IN (0, 1))',
  },
  {
    // Graph workflows (spec GW §5): the same two-place discipline as every row above.
    table: 'agent_user_prefs',
    column: 'graph_use',
    definition: 'graph_use INTEGER NOT NULL DEFAULT 1 CHECK (graph_use IN (0, 1))',
  },
  // C-TRACE: the request's forensic trace, and the seq of this run's main span. No
  // foreign key: evidence must outlive the object it describes (spec §6.2).
  { table: 'agent_runs', column: 'trace_id', definition: 'trace_id TEXT' },
  {
    // The smallest `seq` among the run's spans: one stable anchor per activity row.
    table: 'agent_runs',
    column: 'trace_seq',
    definition: 'trace_seq INTEGER',
  },
  {
    // Per-model capture override; NULL and 'inherit' both mean "use the global mode".
    // Written in both places, exactly like `skill_use` / `graph_use` above.
    table: 'agent_model_policies',
    column: 'trace_capture',
    definition:
      "trace_capture TEXT CHECK (trace_capture IS NULL OR " +
      "trace_capture IN ('inherit', 'off', 'meta', 'full'))",
  },
  // Efficacy round (spec E §4.5.3): same two-place discipline as every row above.
  { table: 'agent_genes', column: 'promoted_skill_id', definition: 'promoted_skill_id TEXT' },
];

/**
 * Indexes that reference an additive column.
 *
 * They must live here and not in `AGENT_SCHEMA_DDL`: `SCHEMA_DDL` runs *before*
 * `applyAdditiveColumnMigrations` (spec E R-02), so on a legacy database the column does not
 * exist yet and `CREATE INDEX ... ON agent_genes (promoted_skill_id)` would abort the boot with
 * "no such column". A fresh database hides the bug completely - which is why the test that
 * proves it builds an old one.
 */
export const AGENT_ADDITIVE_COLUMN_INDEXES: readonly { table: string; sql: string }[] = [
  {
    // Spec §6.2: reaching a run's evidence is `WHERE trace_id = ? AND trace_seq = ?`.
    table: 'agent_runs',
    sql: 'CREATE INDEX IF NOT EXISTS idx_agent_runs_trace ON agent_runs (trace_id, trace_seq)',
  },
  {
    // The detail DTO resolves "which gene produced this skill" once per read.
    table: 'agent_genes',
    sql: 'CREATE INDEX IF NOT EXISTS idx_agent_genes_promoted ON agent_genes (promoted_skill_id)',
  },
];
