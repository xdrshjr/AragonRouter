import { jsonResponse, ok } from '@/lib/api-helpers';
import { readBody, withGraphAdmin } from '@/lib/agent/graph/api';
import { capacity, createAny, listAll } from '@/lib/agent/graph/admin';
import { toGraphDetail, toGraphSummary } from '@/lib/agent/graph/view';
import { GRAPH_SCOPES, GRAPH_STATUSES, type GraphScope, type GraphStatus } from '@/lib/agent/graph/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function readScope(params: URLSearchParams): GraphScope | undefined {
  const raw = params.get('scope');
  if (raw === null || raw === '') return undefined;
  return (GRAPH_SCOPES as readonly string[]).includes(raw) ? (raw as GraphScope) : undefined;
}

function readStatus(params: URLSearchParams): GraphStatus | undefined {
  const raw = params.get('status');
  if (raw === null || raw === '') return undefined;
  return (GRAPH_STATUSES as readonly string[]).includes(raw) ? (raw as GraphStatus) : undefined;
}

/**
 * Every graph of the instance, both scopes (spec GW §6.3).
 *
 * `capacity` rides along because the settings card needs "37 user graphs, 4 templates" next to
 * the caps, and a second round trip for two counts would be careless.
 */
export async function GET(request: Request): Promise<Response> {
  return withGraphAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const page = listAll({
      scope: readScope(params),
      status: readStatus(params),
      ownerUserId: params.get('owner')?.trim() || undefined,
      search: params.get('search')?.trim() || undefined,
      limit: params.get('limit') ? Number(params.get('limit')) : undefined,
      cursor: params.get('cursor'),
    });
    return jsonResponse(
      { data: page.rows.map(toGraphSummary), nextCursor: page.nextCursor, total: page.total, capacity: capacity() },
      200,
      NO_STORE,
    );
  });
}

/**
 * Create a graph as an administrator. `scope: 'platform'` makes it a template, which is the only
 * place that field is honoured - a member can never create a platform row.
 */
export async function POST(request: Request): Promise<Response> {
  return withGraphAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const scope: GraphScope = body.scope === 'platform' ? 'platform' : 'user';
    const created = createAny({ userId: auth.user.id }, body, scope);
    return ok(toGraphDetail(created), 201, NO_STORE);
  });
}
