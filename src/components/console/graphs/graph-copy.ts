/**
 * Enum → dictionary key (spec GW item 76).
 *
 * No sentence is written here: every label is a key, and the key exists in both dictionaries
 * (the type system enforces that). This module exists so no component invents its own mapping
 * from a status to a word, which is how two screens end up disagreeing about "abandoned".
 *
 * The maps are written out **literally** rather than built from a template string. That is not
 * verbosity for its own sake: `tests/ui/i18n-coverage.test.ts` proves there is no dead copy by
 * scanning `src/**` for each key, and a key assembled at runtime (`graph.runs.status.${x}`) is
 * invisible to that scan - so a template would silently turn every translated status into
 * "unreferenced copy" and force the guard to be weakened.
 */
import type { MessageKey } from '@/i18n/types';
import type {
  GraphEndReasonView,
  GraphNodeKindView,
  GraphRunStatusView,
  GraphStatusView,
  GraphStepOutcomeView,
} from '@/components/console/graphs/graph-types';

const STATUS_KEYS: Record<GraphStatusView, MessageKey> = {
  draft: 'graph.status.draft',
  published: 'graph.status.published',
  archived: 'graph.status.archived',
};

const RUN_STATUS_KEYS: Record<GraphRunStatusView, MessageKey> = {
  pending: 'graph.runs.status.pending',
  active: 'graph.runs.status.active',
  completed: 'graph.runs.status.completed',
  abandoned: 'graph.runs.status.abandoned',
  failed: 'graph.runs.status.failed',
};

const END_REASON_KEYS: Record<GraphEndReasonView, MessageKey> = {
  capped: 'graph.runs.reason.capped',
  stale: 'graph.runs.reason.stale',
  stuck: 'graph.runs.reason.stuck',
  user: 'graph.runs.reason.user',
  superseded: 'graph.runs.reason.superseded',
  error: 'graph.runs.reason.error',
};

const OUTCOME_KEYS: Record<GraphStepOutcomeView, MessageKey> = {
  ok: 'graph.runs.outcome.ok',
  blocked: 'graph.runs.outcome.blocked',
  skipped: 'graph.runs.outcome.skipped',
  timeout: 'graph.runs.outcome.timeout',
  deviated: 'graph.runs.outcome.deviated',
};

const KIND_KEYS: Record<GraphNodeKindView, MessageKey> = {
  entry: 'graph.kind.entry',
  step: 'graph.kind.step',
  branch: 'graph.kind.branch',
  tool: 'graph.kind.tool',
  approval: 'graph.kind.approval',
  join: 'graph.kind.join',
  end: 'graph.kind.end',
};

const KIND_HINT_KEYS: Record<GraphNodeKindView, MessageKey> = {
  entry: 'graph.kind.entry.hint',
  step: 'graph.kind.step.hint',
  branch: 'graph.kind.branch.hint',
  tool: 'graph.kind.tool.hint',
  approval: 'graph.kind.approval.hint',
  join: 'graph.kind.join.hint',
  end: 'graph.kind.end.hint',
};

/**
 * The four validator codes that have a sentence of their own.
 *
 * The dictionary keys are lower-case words, not the codes themselves: a key may not contain an
 * underscore or a capital (the namespace-hygiene rule), and the code stays what the API answers
 * with - the two vocabularies are deliberately separate.
 */
const VALIDATION_CODE_KEYS: Record<string, MessageKey> = {
  GRAPH_VALIDATION: 'graph.validation.code.validation',
  GRAPH_CYCLE: 'graph.validation.code.cycle',
  GRAPH_UNREACHABLE_NODE: 'graph.validation.code.unreachable',
  GRAPH_LIMIT_REACHED: 'graph.validation.code.limit',
};

const ACTOR_KEYS: Record<string, MessageKey> = {
  owner: 'graph.revisions.actor.owner',
  admin: 'graph.revisions.actor.admin',
  import: 'graph.revisions.actor.import',
  agent: 'graph.revisions.actor.agent',
  restore: 'graph.revisions.actor.restore',
};

const REPORTED_BY_KEYS: Record<'client' | 'inspector', MessageKey> = {
  client: 'graph.runs.reportedBy.client',
  inspector: 'graph.runs.reportedBy.inspector',
};

export function statusKey(status: GraphStatusView): MessageKey {
  return STATUS_KEYS[status] ?? 'graph.status.draft';
}

export function runStatusKey(status: GraphRunStatusView): MessageKey {
  return RUN_STATUS_KEYS[status] ?? 'graph.runs.status.pending';
}

export function endReasonKey(reason: GraphEndReasonView | null): MessageKey | null {
  return reason === null ? null : (END_REASON_KEYS[reason] ?? null);
}

export function outcomeKey(outcome: GraphStepOutcomeView | null): MessageKey | null {
  return outcome === null ? null : (OUTCOME_KEYS[outcome] ?? null);
}

export function kindKey(kind: GraphNodeKindView): MessageKey {
  return KIND_KEYS[kind] ?? 'graph.kind.step';
}

export function kindHintKey(kind: GraphNodeKindView): MessageKey {
  return KIND_HINT_KEYS[kind] ?? 'graph.kind.step.hint';
}

export function reportedByKey(reportedBy: 'client' | 'inspector' | null): MessageKey | null {
  return reportedBy === null ? null : (REPORTED_BY_KEYS[reportedBy] ?? null);
}

export function revisionActorKey(actor: string): MessageKey {
  return ACTOR_KEYS[actor] ?? 'graph.revisions.actor.owner';
}

export function validationCodeKey(code: string): MessageKey {
  return VALIDATION_CODE_KEYS[code] ?? 'graph.error.invalid';
}

/** The kinds in the order the palette shows them: the shape of a workflow, top to bottom. */
export const PALETTE_KINDS: readonly GraphNodeKindView[] = [
  'entry',
  'step',
  'branch',
  'tool',
  'approval',
  'join',
  'end',
] as const;

/** Which issue code earns which tone in the validation bar. */
export function issueTone(code: string): 'error' | 'warn' {
  return code === 'GRAPH_LIMIT_REACHED' ? 'warn' : 'error';
}
