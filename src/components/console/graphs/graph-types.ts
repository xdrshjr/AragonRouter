/**
 * The console's mirror of the wire shapes (spec GW §2.2, item 77).
 *
 * It is a *mirror*, not an import: the browser bundle must not pull `src/lib/agent/graph` in
 * (that module owns the database and the fast-model client). A contract test compares the two
 * field sets field by field, so a renamed field is caught in CI instead of arriving as
 * `undefined` in the canvas.
 */
export type GraphScopeView = 'user' | 'platform';
export type GraphStatusView = 'draft' | 'published' | 'archived';
export type GraphRunStatusView = 'pending' | 'active' | 'completed' | 'abandoned' | 'failed';
export type GraphEndReasonView = 'capped' | 'stale' | 'stuck' | 'user' | 'superseded' | 'error';
export type GraphStepOutcomeView = 'ok' | 'blocked' | 'skipped' | 'timeout' | 'deviated';
export type GraphNodeKindView = 'entry' | 'step' | 'branch' | 'tool' | 'approval' | 'join' | 'end';
export type GraphConditionOpView = 'always' | 'eq' | 'contains' | 'in' | 'gt' | 'judge';
export type GraphFormView = 'full' | 'compact';

export interface GraphConditionView {
  op: GraphConditionOpView;
  left: string;
  right: string;
}

export interface GraphNodeView {
  id: string;
  kind: GraphNodeKindView;
  title: string;
  purpose: string;
  instruction: string;
  doneWhen: string;
  budgetUnits: number;
  maxVisits: number;
  timeoutTurns: number;
  ui?: { x: number; y: number };
}

export interface GraphEdgeView {
  id: string;
  from: string;
  to: string;
  label: string;
  when: GraphConditionView | null;
}

export interface GraphDefinitionView {
  version: 1;
  entryNodeId: string;
  nodes: GraphNodeView[];
  edges: GraphEdgeView[];
  variables: { name: string; value: string }[];
}

export interface GraphSummaryView {
  id: string;
  scope: GraphScopeView;
  slug: string;
  name: string;
  description: string;
  status: GraphStatusView;
  enabled: boolean;
  pinned: boolean;
  revision: number;
  bytes: number;
  counts: {
    nodes: number;
    edges: number;
    triggers: number;
    runs: number;
    completed: number;
    abandoned: number;
  };
  models: string[] | null;
  tiers: string[] | null;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  archivedAt: number | null;
  lastTriggeredAt: number | null;
}

export interface GraphDetailView extends GraphSummaryView {
  definition: GraphDefinitionView;
  createdBy: string;
}

export interface GraphIssueView {
  code: string;
  path: string;
  message: string;
}

export interface GraphValidateView {
  ok: boolean;
  issues: GraphIssueView[];
  stats: { nodes: number; edges: number; depth: number; maxUnits: number };
}

export interface GraphSimulateView {
  envelopeText: string | null;
  units: number;
  form: GraphFormView | null;
  degraded: { kind: string; reason: string }[];
  wouldTrigger: boolean;
  node: { id: string; title: string } | null;
  budgetUnits: number;
}

export interface GraphRunView {
  id: string;
  workflowId: string;
  workflowRevision: number;
  status: GraphRunStatusView;
  currentNodeId: string;
  currentNodeTitle: string | null;
  stepsDone: number;
  turnsInNode: number;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
  endReason: GraphEndReasonView | null;
}

export interface GraphStepView {
  seq: number;
  nodeId: string;
  enteredAt: number;
  leftAt: number | null;
  outcome: GraphStepOutcomeView | null;
  reportedBy: 'client' | 'inspector' | null;
  edgeId: string | null;
  latencyMs: number | null;
}

export interface GraphRunTimelineView extends GraphRunView {
  steps: GraphStepView[];
}

export interface GraphTriggerView {
  id: string;
  kind: 'keyword' | 'scenario';
  value: string;
  weight: number;
  enabled: boolean;
  position: number;
}

export interface GraphRevisionView {
  revision: number;
  at: number;
  actor: string;
  note: string;
  name: string;
}

export interface GraphPlanJobView {
  jobId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  intent: string;
  draft: GraphDefinitionView | null;
  errorCode: string | null;
  errorMessage: string | null;
  appliedWorkflowId: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export interface GraphStatsView {
  days: number;
  totals: {
    nominated: number;
    triggered: number;
    injected: number;
    advanced: number;
    completed: number;
    abandoned: number;
    unmet: number;
  };
  rates: { trigger: number; complete: number; abandon: number; budgetDropped: number };
  top: { workflowId: string; triggered: number; completed: number }[];
}

export interface GraphSettingsView {
  graph: {
    enabled: boolean;
    budgetUnits: number;
    triggerTopK: number;
    triggerImmediateScore: number;
    maxTurnsPerRun: number;
    revisionKeep: number;
  };
  limits: {
    graphUnits: number;
    compactUnits: number;
    triggerTopK: number;
    triggerImmediateScore: number;
    maxTurnsPerRun: number;
    revisionKeep: number;
  };
  capacity: { mine: number; platform: number; perUserCap: number; platformCap: number };
  skip: { reason: string; count: number }[];
}
