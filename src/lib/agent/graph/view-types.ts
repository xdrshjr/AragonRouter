/**
 * Wire shapes of the graph surface (spec GW §2.2, §6).
 *
 * These are the DTOs the routes answer with and the console mirrors in
 * `src/components/console/graphs/graph-types.ts`; a contract test keeps the two field sets
 * identical, so a renamed field cannot silently become `undefined` in the browser.
 */
import type {
  GraphDefinition,
  GraphEndReason,
  GraphEventKind,
  GraphForm,
  GraphPlanJobStatus,
  GraphRunStatus,
  GraphScope,
  GraphStatus,
  GraphStepOutcome,
  GraphTriggerKind,
} from '@/lib/agent/graph/types';

export interface GraphSummaryDto {
  id: string;
  scope: GraphScope;
  slug: string;
  name: string;
  description: string;
  status: GraphStatus;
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

export interface GraphDetailDto extends GraphSummaryDto {
  definition: GraphDefinition;
  createdBy: string;
}

export interface GraphValidateDto {
  ok: boolean;
  issues: { code: string; path: string; message: string }[];
  stats: { nodes: number; edges: number; depth: number; maxUnits: number };
}

export interface GraphSimulateDto {
  envelopeText: string | null;
  units: number;
  form: GraphForm | null;
  degraded: { kind: string; reason: string }[];
  wouldTrigger: boolean;
  /** The node that would be injected first, when the graph triggers. */
  node: { id: string; title: string } | null;
  budgetUnits: number;
}

export interface GraphStepDto {
  seq: number;
  nodeId: string;
  enteredAt: number;
  leftAt: number | null;
  outcome: GraphStepOutcome | null;
  reportedBy: 'client' | 'inspector' | null;
  edgeId: string | null;
  latencyMs: number | null;
}

export interface GraphRunDto {
  id: string;
  workflowId: string;
  workflowRevision: number;
  status: GraphRunStatus;
  currentNodeId: string;
  currentNodeTitle: string | null;
  stepsDone: number;
  turnsInNode: number;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
  endReason: GraphEndReason | null;
}

export interface GraphRunTimelineDto extends GraphRunDto {
  steps: GraphStepDto[];
}

export interface GraphEventDto {
  id: string;
  at: number;
  kind: GraphEventKind;
  workflowId: string | null;
  runId: string | null;
  nodeId: string | null;
  detail: Record<string, unknown>;
}

export interface GraphRevisionDto {
  revision: number;
  at: number;
  actor: string;
  note: string;
  name: string;
}

export interface GraphTriggerDto {
  id: string;
  kind: GraphTriggerKind;
  value: string;
  weight: number;
  enabled: boolean;
  position: number;
}

export interface GraphPlanJobDto {
  jobId: string;
  status: GraphPlanJobStatus;
  intent: string;
  draft: GraphDefinition | null;
  errorCode: string | null;
  errorMessage: string | null;
  appliedWorkflowId: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

/** What a client's Agent may see (spec GW §6.2): no upstreams, no credentials, no bodies. */
export interface GraphClientViewDto {
  id: string;
  name: string;
  status: GraphStatus;
  triggers: { mode: 'deterministic' | 'inspector' };
  lastRun: { id: string; status: GraphRunStatus; updatedAt: number } | null;
}

export interface GraphClientRunDto {
  runId: string;
  workflowId: string;
  status: GraphRunStatus;
  currentNode: { id: string; title: string; purpose: string; doneWhen: string } | null;
  stepsDone: number;
  next: { edgeId: string; label: string; toTitle: string }[];
}

export interface GraphStatsDto {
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

/** One row of the administrator's run list: ids, verdicts and timings, never content. */
export interface GraphAdminRunDto {
  id: string;
  workflowId: string;
  userId: string;
  status: GraphRunStatus;
  stepsDone: number;
  startedAt: number;
  endedAt: number | null;
  endReason: GraphEndReason | null;
  latencyMs: number | null;
}
