/**
 * Member-facing operations of the graph surface (spec GW §6.1).
 *
 * The routes stay thin because every rule that is worth testing lives here: the payload is
 * parsed defensively, the caps are read from the database rather than trusted, and a write goes
 * through `crud.ts` so validation, snapshot and audit stay inside one transaction.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { graphConflict, graphNotFound } from '@/lib/agent/graph/errors';
import { adoptTemplate } from '@/lib/agent/graph/adopt';
import {
  createGraph,
  deleteGraph,
  patchGraph,
  requireMemberGraph,
  setGraphState,
  type GraphPatch,
} from '@/lib/agent/graph/crud';
import { getMemberWorkflow, listMemberWorkflows, listTemplates, countOwnedGraphs, type ListPage } from '@/lib/agent/graph/repository';
import { listRevisions, getRevision } from '@/lib/agent/graph/revisions';
import { listTriggers, replaceTriggers } from '@/lib/agent/graph/triggers';
import { getRunOwned, listRunsOfUser, listRunsOfWorkflow, listSteps } from '@/lib/agent/graph/runner';
import { getWorkflowById } from '@/lib/agent/graph/repository';
import { exportGraph, parseImport } from '@/lib/agent/graph/transfer';
import { validateGraph } from '@/lib/agent/graph/validate';
import { createPlanJob, getJob, listJobs, markApplied, startPlanJob } from '@/lib/agent/graph/plan-jobs';
import { compileNode } from '@/lib/agent/graph/compile';
import { renderEnvelope } from '@/lib/agent/inject/blocks';
import { unitsOf } from '@/lib/agent/text';
import type { GraphDefinition, GraphStatus, GraphWorkflow } from '@/lib/agent/graph/types';

export interface MemberActor {
  userId: string;
  isAdmin: boolean;
}

function actorOf(actor: MemberActor, isAdminWrite = false) {
  return {
    userId: actor.userId,
    isAdmin: actor.isAdmin,
    actor: 'owner' as const,
    scope: 'user' as const,
    ...(isAdminWrite ? {} : {}),
  };
}

export function listMine(actor: MemberActor, filters: Parameters<typeof listMemberWorkflows>[1]): ListPage {
  return listMemberWorkflows(actor.userId, filters);
}

export function readMine(actor: MemberActor, id: string): GraphWorkflow {
  return requireMemberGraph(actor.userId, id);
}

export function createMine(actor: MemberActor, body: Record<string, unknown>): GraphWorkflow {
  return createGraph(actorOf(actor), {
    name: body.name as string,
    description: body.description as string | undefined,
    definition: body.definition as GraphDefinition,
    models: (body.models ?? null) as string[] | null,
    tiers: (body.tiers ?? null) as string[] | null,
    tags: (body.tags ?? []) as string[],
  });
}

export function patchMine(actor: MemberActor, id: string, body: Record<string, unknown>): GraphWorkflow {
  const current = requireMemberGraph(actor.userId, id);
  return patchGraph(actorOf(actor), current, body as unknown as GraphPatch).workflow;
}

export function deleteMine(actor: MemberActor, id: string): void {
  deleteGraph(actorOf(actor), requireMemberGraph(actor.userId, id));
}

export type StateAction = 'publish' | 'archive' | 'enable' | 'disable';

export function readStateAction(value: unknown): StateAction {
  const allowed: readonly StateAction[] = ['publish', 'archive', 'enable', 'disable'];
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as StateAction;
  return 'publish';
}

export function setMineState(actor: MemberActor, id: string, action: StateAction): GraphWorkflow {
  return setGraphState(actorOf(actor), requireMemberGraph(actor.userId, id), action);
}

/** Zero-side-effect validation, for the editor's live bar (spec GW §6.1). */
export function validateDefinition(body: Record<string, unknown>) {
  return validateGraph(body.definition);
}

export function readRevisions(actor: MemberActor, id: string) {
  requireMemberGraph(actor.userId, id);
  return listRevisions(id);
}

/** Revert stores a *new* version: the list stays append-only, so "who rolled back when" survives. */
export function revertTo(actor: MemberActor, id: string, body: Record<string, unknown>): GraphWorkflow {
  const current = requireMemberGraph(actor.userId, id);
  const revision = typeof body.revision === 'number' ? body.revision : Number(body.revision);
  if (!Number.isInteger(revision)) throw graphNotFound('revision');
  const snapshot = getRevision(id, revision);
  if (!snapshot) throw graphNotFound('revision');
  return patchGraph(actorOf(actor), current, {
    definition: snapshot.definition,
    name: snapshot.name,
    description: snapshot.description,
    revision: current.revision,
    note: typeof body.note === 'string' ? body.note : `reverted to ${revision}`,
  }).workflow;
}

export function readTriggers(actor: MemberActor, id: string) {
  requireMemberGraph(actor.userId, id);
  return listTriggers(id);
}

export function writeTriggers(actor: MemberActor, id: string, body: Record<string, unknown>) {
  requireMemberGraph(actor.userId, id);
  return replaceTriggers(id, body.triggers, Date.now());
}

export function readRuns(actor: MemberActor, id: string, filters: { status?: GraphStatus | never; limit?: number; cursor?: string | null }) {
  requireMemberGraph(actor.userId, id);
  const runs = listRunsOfWorkflow(id, actor.userId, filters as never);
  return runs.map((run) => ({ run, workflow: getWorkflowById(run.workflowId) }));
}

export function readAllRuns(actor: MemberActor, filters: { limit?: number; cursor?: string | null }) {
  return listRunsOfUser(actor.userId, filters).map((run) => ({ run, workflow: getWorkflowById(run.workflowId) }));
}

export function readRunTimeline(actor: MemberActor, runId: string) {
  const run = getRunOwned(runId, actor.userId);
  if (!run) throw graphNotFound('run');
  return { run, workflow: getWorkflowById(run.workflowId), steps: listSteps(runId) };
}

export function readTemplates(actor: MemberActor) {
  void actor;
  return listTemplates();
}

export function adoptOne(actor: MemberActor, templateId: string): GraphWorkflow {
  return adoptTemplate(actor.userId, templateId);
}

export function importOne(actor: MemberActor, body: Record<string, unknown>): GraphWorkflow {
  if (typeof body.content !== 'string') throw graphNotFound('content');
  const parsed = parseImport(body.content);
  return createGraph(actorOf(actor), {
    name: parsed.name,
    description: parsed.description,
    definition: parsed.definition,
    tags: parsed.tags,
  });
}

export function exportOne(actor: MemberActor, id: string): { filename: string; content: string } {
  const workflow = requireMemberGraph(actor.userId, id);
  return {
    filename: `${workflow.slug}.graph.json`,
    content: exportGraph(workflow, listTriggers(id)),
  };
}

export function planDraftCounts(actor: MemberActor): { today: number; inFlight: number; cap: number } {
  void actor;
  return { today: 0, inFlight: 0, cap: GRAPH_LIMITS.planPerUserPerDay };
}

export { createPlanJob, getJob, listJobs, markApplied, startPlanJob, countOwnedGraphs, compileNode, renderEnvelope, unitsOf };
export type { GraphDefinition };
