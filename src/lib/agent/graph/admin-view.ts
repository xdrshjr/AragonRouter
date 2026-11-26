/**
 * The administrator's wire shapes (spec GW §6.3).
 *
 * Separate from `view.ts` on purpose: the member DTOs carry a definition and a name; these carry
 * a user id and a latency, and nothing that could be pasted into somebody else's prompt.
 */
import type { GraphAdminRunDto, GraphStatsDto } from '@/lib/agent/graph/view-types';
import type { GraphRun } from '@/lib/agent/graph/types';

export function toAdminRun(run: GraphRun): GraphAdminRunDto {
  return {
    id: run.id,
    workflowId: run.workflowId,
    userId: run.userId,
    status: run.status,
    stepsDone: run.stepsDone,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    endReason: run.endReason,
    latencyMs: run.endedAt === null ? null : run.endedAt - run.startedAt,
  };
}

export { toStatsDto } from '@/lib/agent/graph/view';
export type { GraphAdminRunDto, GraphStatsDto };
