/**
 * Vocabulary of the graph workflow layer (spec GW §2.3).
 *
 * This module is the bottom of the graph dependency graph: it imports no runtime module at
 * all, so `validate` / `compile` / `transfer` can stay pure functions. Id generation lives
 * here for the same reason - the Web Crypto global is available on every supported Node
 * version, so a random id costs no import.
 */

export const GRAPH_SCOPES = ['user', 'platform'] as const;
export type GraphScope = (typeof GRAPH_SCOPES)[number];

export const GRAPH_STATUSES = ['draft', 'published', 'archived'] as const;
export type GraphStatus = (typeof GRAPH_STATUSES)[number];

export const GRAPH_NODE_KINDS = [
  'entry',
  'step',
  'branch',
  'tool',
  'approval',
  'join',
  'end',
] as const;
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number];

export const GRAPH_CONDITION_OPS = ['always', 'eq', 'contains', 'in', 'gt', 'judge'] as const;
export type GraphConditionOp = (typeof GRAPH_CONDITION_OPS)[number];

export const GRAPH_RUN_STATUSES = [
  'pending',
  'active',
  'completed',
  'abandoned',
  'failed',
] as const;
export type GraphRunStatus = (typeof GRAPH_RUN_STATUSES)[number];

export const GRAPH_END_REASONS = [
  'capped',
  'stale',
  'stuck',
  'user',
  'superseded',
  'error',
] as const;
export type GraphEndReason = (typeof GRAPH_END_REASONS)[number];

export const GRAPH_STEP_OUTCOMES = ['ok', 'blocked', 'skipped', 'timeout', 'deviated'] as const;
export type GraphStepOutcome = (typeof GRAPH_STEP_OUTCOMES)[number];

/** The three outcomes a client may report; the other two are written by the platform only. */
export const GRAPH_CLIENT_OUTCOMES = ['ok', 'blocked', 'skipped'] as const;
export type GraphClientOutcome = (typeof GRAPH_CLIENT_OUTCOMES)[number];

export const GRAPH_REPORTED_BY = ['client', 'inspector'] as const;
export type GraphReportedBy = (typeof GRAPH_REPORTED_BY)[number];

export const GRAPH_ACTORS = ['owner', 'admin', 'import', 'agent', 'restore'] as const;
export type GraphActor = (typeof GRAPH_ACTORS)[number];

export const GRAPH_EVENT_KINDS = [
  'created',
  'updated',
  'published',
  'archived',
  'nominated',
  'triggered',
  'injected',
  'advanced',
  'completed',
  'abandoned',
  'stuck',
  'run_capped',
  'advance_error',
  'plan_applied',
] as const;
export type GraphEventKind = (typeof GRAPH_EVENT_KINDS)[number];

export const GRAPH_TRIGGER_KINDS = ['keyword', 'scenario'] as const;
export type GraphTriggerKind = (typeof GRAPH_TRIGGER_KINDS)[number];

export const GRAPH_PLAN_JOB_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type GraphPlanJobStatus = (typeof GRAPH_PLAN_JOB_STATUSES)[number];

/** `vars.<name>` reads a graph variable, `last.user` / `step.outcome` read the turn. */
export type GraphConditionLeft = 'vars.' | 'last.user' | 'step.outcome';

export interface GraphCondition {
  op: GraphConditionOp;
  left: string;
  right: string;
}

export interface GraphNodeUi {
  x: number;
  y: number;
}

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  title: string;
  purpose: string;
  instruction: string;
  doneWhen: string;
  budgetUnits: number;
  maxVisits: number;
  timeoutTurns: number;
  /** Display-only coordinates: never validated, never injected, never embedded. */
  ui?: GraphNodeUi;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  when: GraphCondition | null;
}

export interface GraphVariable {
  name: string;
  value: string;
}

export interface GraphDefinition {
  version: 1;
  entryNodeId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  variables: GraphVariable[];
}

/* ---- persisted rows --------------------------------------------------------------- */

export interface GraphWorkflow {
  id: string;
  scope: GraphScope;
  ownerUserId: string | null;
  slug: string;
  name: string;
  description: string;
  definition: GraphDefinition;
  status: GraphStatus;
  enabled: boolean;
  pinned: boolean;
  models: string[] | null;
  tiers: string[] | null;
  tags: string[];
  revision: number;
  bytes: number;
  triggerCount: number;
  runCount: number;
  completedCount: number;
  abandonedCount: number;
  createdBy: string;
  publishedBy: string | null;
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  /** Last time any run of this graph was triggered (`null` = never). */
  lastTriggeredAt: number | null;
}

export interface GraphTrigger {
  id: string;
  workflowId: string;
  kind: GraphTriggerKind;
  value: string;
  weight: number;
  enabled: boolean;
  position: number;
  createdAt: number;
}

export interface GraphRun {
  id: string;
  workflowId: string;
  workflowRevision: number;
  conversationKey: string;
  userId: string;
  apiKeyId: string | null;
  modelKey: string;
  status: GraphRunStatus;
  currentNodeId: string;
  stepsDone: number;
  turnsInNode: number;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
  endReason: GraphEndReason | null;
}

export interface GraphRunStep {
  runId: string;
  seq: number;
  nodeId: string;
  enteredAt: number;
  leftAt: number | null;
  outcome: GraphStepOutcome | null;
  reportedBy: GraphReportedBy | null;
  edgeId: string | null;
  latencyMs: number | null;
}

export interface GraphEvent {
  id: string;
  at: number;
  workflowId: string | null;
  runId: string | null;
  nodeId: string | null;
  kind: GraphEventKind;
  detail: Record<string, unknown>;
  actor: string | null;
}

export interface GraphPlanJob {
  id: string;
  userId: string;
  intent: string;
  status: GraphPlanJobStatus;
  draft: GraphDefinition | null;
  modelLabel: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  appliedWorkflowId: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

/** One `(day, workflowId, source)` aggregate row; deliberately carries no user id. */
export interface GraphUsageRow {
  day: string;
  workflowId: string;
  source: string;
  nominated: number;
  triggered: number;
  injected: number;
  advanced: number;
  completed: number;
  abandoned: number;
  unmet: number;
}

/** What the inspector verdict may say about one finished turn. */
export interface GraphInspectorVerdict {
  done: boolean;
  confidence: number;
  /** `deviated` when the client claimed completion but the acceptance sentence failed. */
  outcome: GraphStepOutcome;
}

export type GraphForm = 'full' | 'compact';

/* ---- identifiers ------------------------------------------------------------------ */

const HEX = '0123456789abcdef';

function hexSuffix(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let index = 0; index < length; index += 1) out += HEX.charAt((bytes[index] ?? 0) % 16);
  return out;
}

/** `n_` + 8 hex: the node id the envelope prints. */
export function newNodeId(): string {
  return `n_${hexSuffix(8)}`;
}

export function newEdgeId(): string {
  return `e_${hexSuffix(8)}`;
}

export function newGraphId(): string {
  return `gw_${hexSuffix(10)}`;
}

export function newGraphRunId(): string {
  return `r_${hexSuffix(8)}`;
}

export function newGraphEventId(): string {
  return `gev_${hexSuffix(10)}`;
}

export function newGraphPlanJobId(): string {
  return `gpj_${hexSuffix(10)}`;
}

export function newGraphTriggerId(): string {
  return `gtr_${hexSuffix(8)}`;
}

/** The node id pattern the validator enforces (`n_` + 8 hex). */
export const NODE_ID_PATTERN = /^n_[0-9a-f]{8}$/;
export const EDGE_ID_PATTERN = /^e_[0-9a-f]{8}$/;
