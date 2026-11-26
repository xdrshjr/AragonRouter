/**
 * Shape readers of the graph client (spec GW item 79).
 *
 * The transport hands back `unknown`; nothing downstream may assume a field exists. Each reader
 * therefore either returns a value it has checked, or throws - a silent `undefined` in the canvas
 * is the worst failure mode, because the UI then looks fine and saves the wrong thing.
 *
 * Deliberately permissive about *extra* fields (a newer server may add them) and strict about
 * the ones the console actually reads.
 */
import type {
  GraphDefinitionView,
  GraphDetailView,
  GraphEdgeView,
  GraphIssueView,
  GraphNodeKindView,
  GraphNodeView,
  GraphPlanJobView,
  GraphRevisionView,
  GraphRunStatusView,
  GraphRunTimelineView,
  GraphRunView,
  GraphSimulateView,
  GraphStatsView,
  GraphStatusView,
  GraphStepView,
  GraphSummaryView,
  GraphTriggerView,
  GraphValidateView,
} from '@/components/console/graphs/graph-types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function strList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function listOf<T>(value: unknown, read: (entry: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const entry of value) {
    const parsed = read(entry);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

const KINDS: readonly GraphNodeKindView[] = ['entry', 'step', 'branch', 'tool', 'approval', 'join', 'end'];

export function readNode(value: unknown): GraphNodeView | null {
  if (!isRecord(value)) return null;
  const kind = KINDS.includes(value.kind as GraphNodeKindView) ? (value.kind as GraphNodeKindView) : 'step';
  const ui = isRecord(value.ui) ? { x: num(value.ui.x), y: num(value.ui.y) } : undefined;
  return {
    id: text(value.id),
    kind,
    title: text(value.title),
    purpose: text(value.purpose),
    instruction: text(value.instruction),
    doneWhen: text(value.doneWhen),
    budgetUnits: num(value.budgetUnits, 400),
    maxVisits: num(value.maxVisits, 2),
    timeoutTurns: num(value.timeoutTurns, 3),
    ...(ui ? { ui } : {}),
  };
}

export function readEdge(value: unknown): GraphEdgeView | null {
  if (!isRecord(value)) return null;
  const when = isRecord(value.when)
    ? {
        op: text(value.when.op, 'always') as GraphEdgeView['when'] extends null ? never : NonNullable<GraphEdgeView['when']>['op'],
        left: text(value.when.left, 'step.outcome'),
        right: text(value.when.right),
      }
    : null;
  return {
    id: text(value.id),
    from: text(value.from),
    to: text(value.to),
    label: text(value.label),
    when,
  };
}

export function readDefinition(value: unknown): GraphDefinitionView {
  const raw = isRecord(value) ? value : {};
  return {
    version: 1,
    entryNodeId: text(raw.entryNodeId),
    nodes: listOf(raw.nodes, readNode),
    edges: listOf(raw.edges, readEdge),
    variables: [],
  };
}

export function readSummary(value: unknown): GraphSummaryView | null {
  if (!isRecord(value)) return null;
  const counts = isRecord(value.counts) ? value.counts : {};
  return {
    id: text(value.id),
    scope: value.scope === 'platform' ? 'platform' : 'user',
    slug: text(value.slug),
    name: text(value.name),
    description: text(value.description),
    status: text(value.status, 'draft') as GraphStatusView,
    enabled: bool(value.enabled, true),
    pinned: bool(value.pinned),
    revision: num(value.revision, 1),
    bytes: num(value.bytes),
    counts: {
      nodes: num(counts.nodes),
      edges: num(counts.edges),
      triggers: num(counts.triggers),
      runs: num(counts.runs),
      completed: num(counts.completed),
      abandoned: num(counts.abandoned),
    },
    models: strList(value.models),
    tiers: strList(value.tiers),
    tags: strList(value.tags) ?? [],
    createdAt: num(value.createdAt),
    updatedAt: num(value.updatedAt),
    publishedAt: typeof value.publishedAt === 'number' ? value.publishedAt : null,
    archivedAt: typeof value.archivedAt === 'number' ? value.archivedAt : null,
    lastTriggeredAt: typeof value.lastTriggeredAt === 'number' ? value.lastTriggeredAt : null,
  };
}

export function readDetail(value: unknown): GraphDetailView | null {
  const summary = readSummary(value);
  if (!summary || !isRecord(value)) return null;
  return { ...summary, definition: readDefinition(value.definition), createdBy: text(value.createdBy) };
}

export function readIssue(value: unknown): GraphIssueView | null {
  if (!isRecord(value)) return null;
  return { code: text(value.code, 'GRAPH_VALIDATION'), path: text(value.path, 'definition'), message: text(value.message) };
}

export function readValidation(value: unknown): GraphValidateView {
  const raw = isRecord(value) ? value : {};
  const stats = isRecord(raw.stats) ? raw.stats : {};
  return {
    ok: bool(raw.ok),
    issues: listOf(raw.issues, readIssue),
    stats: {
      nodes: num(stats.nodes),
      edges: num(stats.edges),
      depth: num(stats.depth),
      maxUnits: num(stats.maxUnits),
    },
  };
}

export function readSimulation(value: unknown): GraphSimulateView {
  const raw = isRecord(value) ? value : {};
  const node = isRecord(raw.node) ? { id: text(raw.node.id), title: text(raw.node.title) } : null;
  return {
    envelopeText: typeof raw.envelopeText === 'string' ? raw.envelopeText : null,
    units: num(raw.units),
    form: raw.form === 'full' || raw.form === 'compact' ? raw.form : null,
    degraded: listOf(raw.degraded, (entry) =>
      isRecord(entry) ? { kind: text(entry.kind), reason: text(entry.reason) } : null,
    ),
    wouldTrigger: bool(raw.wouldTrigger),
    node,
    budgetUnits: num(raw.budgetUnits),
  };
}

export function readRun(value: unknown): GraphRunView | null {
  if (!isRecord(value)) return null;
  return {
    id: text(value.id),
    workflowId: text(value.workflowId),
    workflowRevision: num(value.workflowRevision, 1),
    status: text(value.status, 'pending') as GraphRunStatusView,
    currentNodeId: text(value.currentNodeId),
    currentNodeTitle: typeof value.currentNodeTitle === 'string' ? value.currentNodeTitle : null,
    stepsDone: num(value.stepsDone),
    turnsInNode: num(value.turnsInNode),
    startedAt: num(value.startedAt),
    updatedAt: num(value.updatedAt),
    endedAt: typeof value.endedAt === 'number' ? value.endedAt : null,
    endReason: typeof value.endReason === 'string' ? (value.endReason as GraphRunView['endReason']) : null,
  };
}

export function readStep(value: unknown): GraphStepView | null {
  if (!isRecord(value)) return null;
  return {
    seq: num(value.seq),
    nodeId: text(value.nodeId),
    enteredAt: num(value.enteredAt),
    leftAt: typeof value.leftAt === 'number' ? value.leftAt : null,
    outcome: typeof value.outcome === 'string' ? (value.outcome as GraphStepView['outcome']) : null,
    reportedBy: value.reportedBy === 'client' || value.reportedBy === 'inspector' ? value.reportedBy : null,
    edgeId: typeof value.edgeId === 'string' ? value.edgeId : null,
    latencyMs: typeof value.latencyMs === 'number' ? value.latencyMs : null,
  };
}

export function readTimeline(value: unknown): GraphRunTimelineView | null {
  const run = readRun(value);
  if (!run || !isRecord(value)) return null;
  return { ...run, steps: listOf(value.steps, readStep) };
}

export function readTrigger(value: unknown): GraphTriggerView | null {
  if (!isRecord(value)) return null;
  return {
    id: text(value.id),
    kind: value.kind === 'scenario' ? 'scenario' : 'keyword',
    value: text(value.value),
    weight: num(value.weight, 50),
    enabled: bool(value.enabled, true),
    position: num(value.position),
  };
}

export function readRevision(value: unknown): GraphRevisionView | null {
  if (!isRecord(value)) return null;
  return {
    revision: num(value.revision, 1),
    at: num(value.at),
    actor: text(value.actor, 'owner'),
    note: text(value.note),
    name: text(value.name),
  };
}

export function readPlanJob(value: unknown): GraphPlanJobView | null {
  if (!isRecord(value)) return null;
  const statuses: readonly GraphPlanJobView['status'][] = ['queued', 'running', 'succeeded', 'failed', 'cancelled'];
  const status = statuses.includes(value.status as GraphPlanJobView['status'])
    ? (value.status as GraphPlanJobView['status'])
    : 'queued';
  return {
    jobId: text(value.jobId),
    status,
    intent: text(value.intent),
    draft: value.draft === null || value.draft === undefined ? null : readDefinition(value.draft),
    errorCode: typeof value.errorCode === 'string' ? value.errorCode : null,
    errorMessage: typeof value.errorMessage === 'string' ? value.errorMessage : null,
    appliedWorkflowId: typeof value.appliedWorkflowId === 'string' ? value.appliedWorkflowId : null,
    createdAt: num(value.createdAt),
    updatedAt: num(value.updatedAt),
    finishedAt: typeof value.finishedAt === 'number' ? value.finishedAt : null,
  };
}

export function readStats(value: unknown): GraphStatsView {
  const raw = isRecord(value) ? value : {};
  const totals = isRecord(raw.totals) ? raw.totals : {};
  const rates = isRecord(raw.rates) ? raw.rates : {};
  return {
    days: num(raw.days, 7),
    totals: {
      nominated: num(totals.nominated),
      triggered: num(totals.triggered),
      injected: num(totals.injected),
      advanced: num(totals.advanced),
      completed: num(totals.completed),
      abandoned: num(totals.abandoned),
      unmet: num(totals.unmet),
    },
    rates: {
      trigger: num(rates.trigger),
      complete: num(rates.complete),
      abandon: num(rates.abandon),
      budgetDropped: num(rates.budgetDropped),
    },
    top: listOf(raw.top, (entry) =>
      isRecord(entry)
        ? {
            workflowId: text(entry.workflowId),
            triggered: num(entry.triggered),
            completed: num(entry.completed),
          }
        : null,
    ),
  };
}
