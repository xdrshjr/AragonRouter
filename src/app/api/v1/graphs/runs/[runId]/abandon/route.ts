import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { abandonClientRun } from '@/lib/agent/graph/client';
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
 * Explicit give-up (spec GW §6.2): `end_reason='user'`.
 *
 * Idempotent on purpose - an Agent that abandons twice gets the same terminal row, because
 * "stop this workflow" has one meaning and retrying it must not be an error.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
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
    const run = abandonClientRun(
      { ownerUserId: auth.apiKey.ownerUserId, tier: access.tier ?? DEFAULT_USER_TIER, isAdmin: !access.restricted },
      runId,
    );
    return jsonResponse(
      { data: { runId: run.id, status: run.status, endReason: run.endReason } },
      200,
      NO_STORE,
    );
  } catch (error) {
    if (error instanceof GraphError) return agentFail(error.code, error.message, error.status, error.details);
    throw error;
  }
}
