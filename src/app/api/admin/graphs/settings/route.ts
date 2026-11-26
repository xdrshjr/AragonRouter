import { ok } from '@/lib/api-helpers';
import { readBody, withGraphAdmin } from '@/lib/agent/graph/api';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { capacity } from '@/lib/agent/graph/admin';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { skipCounters } from '@/lib/agent/counters';
import { GRAPH_SKIP_REASONS } from '@/lib/agent/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/** The switches, the caps and the live "why did nothing happen" counters. */
export async function GET(request: Request): Promise<Response> {
  return withGraphAdmin(request, () => {
    const config = loadAgentConfig();
    return ok(
      {
        graph: config.graph,
        limits: {
          graphUnits: GRAPH_LIMITS.graphUnits,
          compactUnits: GRAPH_LIMITS.compactUnits,
          triggerTopK: GRAPH_LIMITS.triggerTopK,
          triggerImmediateScore: GRAPH_LIMITS.triggerImmediateScore,
          maxTurnsPerRun: GRAPH_LIMITS.maxTurnsPerRun,
          revisionKeep: GRAPH_LIMITS.revisionKeep,
        },
        capacity: capacity(),
        // The graph subset of the in-memory counters: the answer to "we noticed, then what".
        skip: skipCounters()
          .snapshot()
          .filter((entry) => GRAPH_SKIP_REASONS.includes(entry.reason)),
      },
      200,
      NO_STORE,
    );
  });
}

/**
 * Write `agent_config.graph` (spec GW §6.3).
 *
 * A patch is merged and clamped by the same gate every other setting goes through, so a value
 * out of range is pulled to the nearest bound instead of being rejected - one code path, one
 * behaviour, no second validator to drift.
 */
export async function PUT(request: Request): Promise<Response> {
  return withGraphAdmin(request, async (incoming) => {
    const body = await readBody(incoming);
    const patch = typeof body.graph === 'object' && body.graph !== null ? body.graph : body;
    const next = mergeAgentConfig(loadAgentConfig(), { graph: patch });
    const saved = saveAgentConfig(next);
    return ok({ graph: saved.graph }, 200, NO_STORE);
  });
}
