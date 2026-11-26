/**
 * Row → wire shape (spec GW §2.2, §6).
 *
 * One mapper per DTO, all in one module, so a field cannot be serialised differently by the
 * member route, the client route and the administrator route. Nothing here reads a definition
 * body into a summary: a list of twenty graphs must not carry twenty graphs' worth of text.
 */
import type {
  GraphClientRunDto,
  GraphClientViewDto,
  GraphDetailDto,
  GraphEventDto,
  GraphPlanJobDto,
  GraphRevisionDto,
  GraphRunDto,
  GraphRunTimelineDto,
  GraphStatsDto,
  GraphStepDto,
  GraphSummaryDto,
  GraphTriggerDto,
} from '@/lib/agent/graph/view-types';
import type {
  GraphEvent,
  GraphPlanJob,
  GraphRun,
  GraphRunStep,
  GraphTrigger,
  GraphWorkflow,
} from '@/lib/agent/graph/types';
import type { GraphRevision } from '@/lib/agent/graph/revisions';
import type { GraphUsageTotals } from '@/lib/agent/graph/usage';
import type { GraphUsageTopRow } from '@/lib/agent/graph/usage';

/** The node count and edge count a list row shows, read from the parsed definition it carries. */
function countsOf(workflow: GraphWorkflow): GraphSummaryDto['counts'] {
  return {
    nodes: workflow.definition.nodes.length,
    edges: workflow.definition.edges.length,
    triggers: workflow.triggerCount,
    runs: workflow.runCount,
    completed: workflow.completedCount,
    abandoned: workflow.abandonedCount,
  };
}

export function toGraphSummary(workflow: GraphWorkflow): GraphSummaryDto {
  return {
    id: workflow.id,
    scope: workflow.scope,
    slug: workflow.slug,
    name: workflow.name,
    description: workflow.description,
    status: workflow.status,
    enabled: workflow.enabled,
    pinned: workflow.pinned,
    revision: workflow.revision,
    bytes: workflow.bytes,
    counts: countsOf(workflow),
    models: workflow.models,
    tiers: workflow.tiers,
    tags: workflow.tags,
    createdAt: workflow.createdAt,
    updatedAt: workflow.updatedAt,
    publishedAt: workflow.publishedAt,
    archivedAt: workflow.archivedAt,
    lastTriggeredAt: workflow.lastTriggeredAt,
  };
}

export function toGraphDetail(workflow: GraphWorkflow): GraphDetailDto {
  return { ...toGraphSummary(workflow), definition: workflow.definition, createdBy: workflow.createdBy };
}

export function toTriggerDto(trigger: GraphTrigger): GraphTriggerDto {
  return {
    id: trigger.id,
    kind: trigger.kind,
    value: trigger.value,
    weight: trigger.weight,
    enabled: trigger.enabled,
    position: trigger.position,
  };
}

export function toRevisionDto(revision: GraphRevision): GraphRevisionDto {
  return {
    revision: revision.revision,
    at: revision.createdAt,
    actor: revision.actor,
    note: revision.note,
    name: revision.name,
  };
}

export function toStepDto(step: GraphRunStep): GraphStepDto {
  return {
    seq: step.seq,
    nodeId: step.nodeId,
    enteredAt: step.enteredAt,
    leftAt: step.leftAt,
    outcome: step.outcome,
    reportedBy: step.reportedBy,
    edgeId: step.edgeId,
    latencyMs: step.latencyMs,
  };
}

/** The title of the node a run sits on, read from the graph's own definition. */
function nodeTitle(workflow: GraphWorkflow | null, nodeId: string): string | null {
  if (!workflow) return null;
  return workflow.definition.nodes.find((node) => node.id === nodeId)?.title ?? null;
}

export function toRunDto(run: GraphRun, workflow: GraphWorkflow | null): GraphRunDto {
  return {
    id: run.id,
    workflowId: run.workflowId,
    workflowRevision: run.workflowRevision,
    status: run.status,
    currentNodeId: run.currentNodeId,
    currentNodeTitle: nodeTitle(workflow, run.currentNodeId),
    stepsDone: run.stepsDone,
    turnsInNode: run.turnsInNode,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    endedAt: run.endedAt,
    endReason: run.endReason,
  };
}

export function toRunTimeline(run: GraphRun, workflow: GraphWorkflow | null, steps: readonly GraphRunStep[]): GraphRunTimelineDto {
  return { ...toRunDto(run, workflow), steps: steps.map(toStepDto) };
}

export function toEventDto(event: GraphEvent): GraphEventDto {
  return {
    id: event.id,
    at: event.at,
    kind: event.kind,
    workflowId: event.workflowId,
    runId: event.runId,
    nodeId: event.nodeId,
    detail: event.detail,
  };
}

export function toPlanJobDto(job: GraphPlanJob): GraphPlanJobDto {
  return {
    jobId: job.id,
    status: job.status,
    intent: job.intent,
    draft: job.draft,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    appliedWorkflowId: job.appliedWorkflowId,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
  };
}

/**
 * What a client's Agent may see (spec GW §6.2): the name, the status, how it triggers, and the
 * last run. Never the definition, never an upstream, never a credential, never a body.
 */
export function toClientView(workflow: GraphWorkflow, lastRun: GraphRun | null): GraphClientViewDto {
  return {
    id: workflow.id,
    name: workflow.name,
    status: workflow.status,
    triggers: { mode: workflow.triggerCount > 0 ? 'deterministic' : 'inspector' },
    lastRun: lastRun ? { id: lastRun.id, status: lastRun.status, updatedAt: lastRun.updatedAt } : null,
  };
}

/** The current node plus the next hops: everything an HTTP-capable Agent needs, nothing more. */
export function toClientRun(run: GraphRun, workflow: GraphWorkflow): GraphClientRunDto {
  const node = workflow.definition.nodes.find((entry) => entry.id === run.currentNodeId) ?? null;
  const next = workflow.definition.edges
    .filter((edge) => edge.from === run.currentNodeId)
    .slice(0, 3)
    .map((edge) => ({
      edgeId: edge.id,
      label: edge.label,
      toTitle: workflow.definition.nodes.find((entry) => entry.id === edge.to)?.title ?? edge.to,
    }));
  return {
    runId: run.id,
    workflowId: run.workflowId,
    status: run.status,
    currentNode: node
      ? { id: node.id, title: node.title, purpose: node.purpose, doneWhen: node.doneWhen }
      : null,
    stepsDone: run.stepsDone,
    next,
  };
}

export function toStatsDto(
  totals: GraphUsageTotals,
  top: readonly GraphUsageTopRow[],
  days: number,
): GraphStatsDto {
  const percentage = (value: number, base: number): number =>
    base === 0 ? 0 : Math.round((value / base) * 1000) / 10;
  return {
    days,
    totals,
    rates: {
      trigger: percentage(totals.triggered, totals.nominated),
      complete: percentage(totals.completed, totals.triggered),
      abandon: percentage(totals.abandoned, totals.triggered),
      budgetDropped: percentage(totals.unmet, totals.triggered),
    },
    top: top.map((row) => ({
      workflowId: row.workflowId,
      triggered: row.triggered,
      completed: row.completed,
    })),
  };
}
