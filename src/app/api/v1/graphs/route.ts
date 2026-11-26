import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { listClientGraphs } from '@/lib/agent/graph/client';
import { listRunsOfWorkflow } from '@/lib/agent/graph/runner';
import { toClientView } from '@/lib/agent/graph/view';
import { resolveKeyAccess, type KeyAccess } from '@/lib/model-catalog';
import { DEFAULT_USER_TIER } from '@/lib/types';
import type { GraphRun } from '@/lib/agent/graph/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/** The newest run of one graph for this caller, or `null`; one query per graph, never a scan. */
function lastRunOf(workflowId: string, userId: string): GraphRun | null {
  const rows = listRunsOfWorkflow(workflowId, userId, { limit: 1 });
  return rows[0] ?? null;
}

/**
 * "Which workflows may I use right now?" (spec GW §6.2, AC-GW-26).
 *
 * The answer carries a name, a status, how the graph triggers and its last run id - and nothing
 * else. No definition (a client that wants the text reads it in the envelope), no upstream, no
 * credential, no owner id. A system key owns nothing, so its list is empty rather than an error.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  const ownerUserId = auth.apiKey.ownerUserId;
  let access: KeyAccess;
  try {
    access = resolveKeyAccess(auth.apiKey);
  } catch {
    // Fail closed: an unreadable tier narrows the list rather than widening it.
    access = { tier: DEFAULT_USER_TIER, restricted: true, userId: ownerUserId };
  }
  const workflows = listClientGraphs({
    ownerUserId,
    tier: access.tier ?? DEFAULT_USER_TIER,
    isAdmin: !access.restricted,
  });
  const data = workflows.map((workflow) =>
    toClientView(workflow, ownerUserId === null ? null : lastRunOf(workflow.id, ownerUserId)),
  );
  return jsonResponse({ object: 'list', data }, 200, NO_STORE);
}
