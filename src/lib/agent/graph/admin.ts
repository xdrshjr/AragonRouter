/**
 * Administrator operations (spec GW §6.3).
 *
 * The admin surface differs from the member one in exactly two ways, and nothing else:
 *  - it may read and write **both** scopes, including the platform templates;
 *  - it may change the gateway-wide switches and read the aggregated statistics.
 *
 * It still cannot read conversation content - the schema has none - and it still answers "not
 * found" rather than "forbidden" for an id that does not exist.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { graphNotFound } from '@/lib/agent/graph/errors';
import { createGraph, deleteGraph, patchGraph, setGraphState, type GraphPatch, type GraphStateAction } from '@/lib/agent/graph/crud';
import { countScope, getWorkflowById, listAllWorkflows, type ListPage } from '@/lib/agent/graph/repository';
import { listWorkflowEvents } from '@/lib/agent/graph/events';
import { listAllRuns } from '@/lib/agent/graph/runner';
import { readUsageTop, readUsageTotals } from '@/lib/agent/graph/usage';
import { toAdminRun, toStatsDto } from '@/lib/agent/graph/admin-view';
import type { GraphDefinition, GraphScope, GraphWorkflow } from '@/lib/agent/graph/types';

export interface AdminActor {
  userId: string;
}

export function listAll(filters: Parameters<typeof listAllWorkflows>[0]): ListPage {
  return listAllWorkflows(filters);
}

export function readAny(id: string): GraphWorkflow {
  const workflow = getWorkflowById(id);
  if (!workflow) throw graphNotFound();
  return workflow;
}

/** An administrator may create a platform template; that is the only place `scope` is honoured. */
export function createAny(actor: AdminActor, body: Record<string, unknown>, scope: GraphScope): GraphWorkflow {
  return createGraph(
    { userId: actor.userId, isAdmin: true, actor: 'admin', scope },
    {
      name: body.name as string,
      description: body.description as string | undefined,
      definition: body.definition as GraphDefinition,
      models: (body.models ?? null) as string[] | null,
      tiers: (body.tiers ?? null) as string[] | null,
      tags: (body.tags ?? []) as string[],
    },
  );
}

export function patchAny(actor: AdminActor, id: string, body: Record<string, unknown>): GraphWorkflow {
  const current = readAny(id);
  return patchGraph(
    { userId: actor.userId, isAdmin: true, actor: 'admin', scope: current.scope },
    current,
    body as unknown as GraphPatch,
  ).workflow;
}

export function setAnyState(actor: AdminActor, id: string, action: GraphStateAction): GraphWorkflow {
  const current = readAny(id);
  return setGraphState(
    { userId: actor.userId, isAdmin: true, actor: 'admin', scope: current.scope },
    current,
    action,
  );
}

export function deleteAny(actor: AdminActor, id: string): void {
  const current = readAny(id);
  deleteGraph({ userId: actor.userId, isAdmin: true, actor: 'admin', scope: current.scope }, current);
}

/** How full the two libraries are: the numbers the settings card shows next to the caps. */
export function capacity(): { mine: number; platform: number; perUserCap: number; platformCap: number } {
  return {
    mine: countScope('user'),
    platform: countScope('platform'),
    perUserCap: GRAPH_LIMITS.perUserCap,
    platformCap: GRAPH_LIMITS.platformCap,
  };
}

/** The site-wide run list: ids, verdicts, timings. Never a body (spec GW §6.3). */
export function readAllRuns(limit: number, cursor: string | null) {
  return listAllRuns({ limit, cursor }).map(toAdminRun);
}

/** Per-graph audit trail, for the "why did this happen" question. */
export function readEvents(workflowId: string) {
  return listWorkflowEvents(workflowId, 50);
}

/** Trigger / completion / abandonment / budget-drop rates over a window. */
export function stats(days: number, now: number = Date.now()) {
  return toStatsDto(readUsageTotals(days, now), readUsageTop(days, 10, now), days);
}
