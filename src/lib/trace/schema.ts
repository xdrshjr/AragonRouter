import { TRACE_BODY_ROLES, TRACE_CAPTURE_STATES, TRACE_OUTCOMES, TRACE_STAGES } from '@/lib/trace/limits';

/**
 * C-TRACE: the three forensic tables (spec §6.1).
 *
 * Deliberately free of any import from `db.ts`: that module splices this string into its own
 * boot sequence, so an import the other way would be a cycle. Everything here is idempotent
 * (`IF NOT EXISTS`) and additive - a deployed database keeps every row it has.
 */

const stageList = TRACE_STAGES.map((stage) => `'${stage}'`).join(', ');
const roleList = TRACE_BODY_ROLES.map((role) => `'${role}'`).join(', ');
const outcomeList = TRACE_OUTCOMES.map((outcome) => `'${outcome}'`).join(', ');
const captureStateList = TRACE_CAPTURE_STATES.map((state) => `'${state}'`).join(', ');

export const TRACE_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS request_traces (
  trace_id TEXT PRIMARY KEY,
  -- No foreign key on purpose: the log row leaves on its own retention clock, and a trace
  -- must outlive neither more nor less than its own \`expires_at\`.
  request_log_id TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  user_id TEXT,
  api_key_id TEXT,
  protocol TEXT NOT NULL,
  path TEXT NOT NULL,
  model TEXT,
  route_model TEXT,
  upstream_model TEXT,
  stream INTEGER NOT NULL DEFAULT 0 CHECK (stream IN (0, 1)),
  status INTEGER,
  capture_mode TEXT NOT NULL CHECK (capture_mode IN ('meta', 'full')),
  -- The lifecycle of the whole capture. Only \`finishTrace()\` writes it (spec RV-14).
  capture_state TEXT NOT NULL DEFAULT 'open' CHECK (capture_state IN (${captureStateList})),
  span_count INTEGER NOT NULL DEFAULT 0,
  agent_run_count INTEGER NOT NULL DEFAULT 0,
  -- Copied from request_logs.agent_applied ('r1g2m3') so the list needs no join for the badge.
  agent_applied TEXT,
  request_bytes INTEGER NOT NULL DEFAULT 0,
  response_bytes INTEGER NOT NULL DEFAULT 0,
  stored_body_bytes INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
  redaction_hits INTEGER NOT NULL DEFAULT 0,
  redaction_version INTEGER NOT NULL DEFAULT 1,
  conversation_key TEXT,
  turn INTEGER,
  -- maintenance compares this column; never a "created_at + N" expression at read time,
  -- so changing the retention variable cannot silently resurrect an expired trace.
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_request_traces_created
  ON request_traces (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_traces_log
  ON request_traces (request_log_id);
CREATE INDEX IF NOT EXISTS idx_request_traces_expiry
  ON request_traces (expires_at);
CREATE INDEX IF NOT EXISTS idx_request_traces_user
  ON request_traces (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS request_trace_spans (
  trace_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN (${stageList})),
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL CHECK (outcome IN (${outcomeList})),
  reason TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  latency_ms INTEGER,
  -- Which upstream attempt this span belongs to; NULL for every earlier phase.
  attempt INTEGER,
  provider_id TEXT,
  credential_id TEXT,
  egress_node_id TEXT,
  -- The agent_runs.id this span belongs to: the activity stream's way back in.
  run_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  body_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (trace_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_trace_spans_run ON request_trace_spans (run_id);

CREATE TABLE IF NOT EXISTS request_trace_bodies (
  trace_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL CHECK (role IN (${roleList})),
  mime TEXT NOT NULL DEFAULT 'application/json',
  -- Bodies over TRACE_INLINE_BODY_BYTES are gzipped before base64: text compresses 60-80%.
  encoding TEXT NOT NULL DEFAULT 'utf8' CHECK (encoding IN ('utf8', 'gzip+base64')),
  -- Write order is fixed: redact -> sha256 -> truncate (spec RV-11). Both columns therefore
  -- describe the *redacted full text*, never the possibly-truncated \`content\`.
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
  redaction_hits INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (trace_id, seq, role, part)
);
CREATE INDEX IF NOT EXISTS idx_trace_bodies_trace ON request_trace_bodies (trace_id, seq);
`.trim();
