import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { readClientOutcome, readClientRun, reportClientOutcome } from '@/lib/agent/graph/client';
import { toClientRun } from '@/lib/agent/graph/view';
import { getWorkflowById } from '@/lib/agent/graph/repository';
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

function readNote(value: unknown): string | null {
  return typeof value === 'string' ? value.slice(0, 500) : null;
}

/**
 * `{ outcome: ok | blocked | skipped, note? }` → advance one node (spec GW §2.7 step 1).
 *
 * Idempotent on `(runId, nodeId, outcome)`: the third identical POST still answers 200 while the
 * step table holds exactly one row (AC-GW-27). A client that retries because it lost the first
 * response therefore cannot double-advance the run.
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
  const scope = {
    ownerUserId: auth.apiKey.ownerUserId,
    tier: access.tier ?? DEFAULT_USER_TIER,
    isAdmin: !access.restricted,
  };
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const outcome = readClientOutcome(body.outcome);
    readClientRun(scope, runId);
    const result = await reportClientOutcome({ scope, runId, outcome, note: readNote(body.note) });
    const workflow = getWorkflowById(result.run.workflowId);
    return jsonResponse(
      {
        data: workflow ? toClientRun(result.run, workflow) : null,
        advanced: result.advanced,
      },
      200,
      NO_STORE,
    );
  } catch (error) {
    if (error instanceof GraphError) return agentFail(error.code, error.message, error.status, error.details);
    throw error;
  }
}
