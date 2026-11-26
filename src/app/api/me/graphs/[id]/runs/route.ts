import { jsonResponse } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { readRuns } from '@/lib/agent/graph/service';
import { toRunDto } from '@/lib/agent/graph/view';
import { GRAPH_RUN_STATUSES, type GraphRunStatus } from '@/lib/agent/graph/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function readStatus(params: URLSearchParams): GraphRunStatus | undefined {
  const raw = params.get('status');
  if (raw === null || raw === '') return undefined;
  return (GRAPH_RUN_STATUSES as readonly string[]).includes(raw) ? (raw as GraphRunStatus) : undefined;
}

/**
 * The runs of one graph (spec GW §6.1).
 *
 * A run list is a *history* view, so it shows the verdict, the step count and the reason - never
 * any conversation content, which the schema does not store in the first place.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const rows = readRuns({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id, {
      status: readStatus(params) as never,
      limit: params.get('limit') ? Number(params.get('limit')) : undefined,
      cursor: params.get('cursor'),
    });
    return jsonResponse(
      { data: rows.map(({ run, workflow }) => toRunDto(run, workflow)) },
      200,
      NO_STORE,
    );
  });
}
