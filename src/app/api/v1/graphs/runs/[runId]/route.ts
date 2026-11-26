import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { readClientTimeline } from '@/lib/agent/graph/client';
import { toClientRun } from '@/lib/agent/graph/view';
import { agentFail } from '@/lib/agent/http';
import { GraphError } from '@/lib/agent/graph/errors';
import { resolveKeyAccess } from '@/lib/model-catalog';
import { DEFAULT_USER_TIER } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ runId: string }>;
}

/**
 * "Where am I, and what comes next?" (spec GW §6.2).
 *
 * This is the read side of the fast path: an Agent that can make HTTP calls does not need to
 * parse the envelope to know which step it is on, and it can fetch the acceptance sentence
 * again if the envelope scrolled out of its context.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { runId } = await params;
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  let access;
  try {
    access = resolveKeyAccess(auth.apiKey);
  } catch {
    access = { tier: DEFAULT_USER_TIER, restricted: true, userId: auth.apiKey.ownerUserId };
  }
  try {
    const { run, workflow } = readClientTimeline(
      { ownerUserId: auth.apiKey.ownerUserId, tier: access.tier ?? DEFAULT_USER_TIER, isAdmin: !access.restricted },
      runId,
    );
    return jsonResponse({ data: toClientRun(run, workflow) }, 200, NO_STORE);
  } catch (error) {
    if (error instanceof GraphError) return agentFail(error.code, error.message, error.status, error.details);
    throw error;
  }
}
