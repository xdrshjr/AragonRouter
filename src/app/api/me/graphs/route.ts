import { jsonResponse, ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { createMine, listMine } from '@/lib/agent/graph/service';
import { toGraphDetail, toGraphSummary } from '@/lib/agent/graph/view';
import { GRAPH_STATUSES, type GraphStatus } from '@/lib/agent/graph/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A member's graphs are private: no client, proxy or CDN may keep a copy. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function readStatus(params: URLSearchParams): GraphStatus | undefined {
  const raw = params.get('status');
  if (raw === null || raw === '') return undefined;
  return (GRAPH_STATUSES as readonly string[]).includes(raw) ? (raw as GraphStatus) : undefined;
}

function readEnabled(params: URLSearchParams): boolean | undefined {
  const raw = params.get('enabled');
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return undefined;
}

/**
 * One page of the caller's own graphs (spec GW §6.1).
 *
 * `nextCursor`, `total` and `cap` are siblings of `data`, which is why this is not the plain
 * `ok()` envelope: the console shows "12 of 50" without a second request.
 */
export async function GET(request: Request): Promise<Response> {
  return withGraphMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const actor = { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
    const page = listMine(actor, {
      status: readStatus(params),
      enabled: readEnabled(params),
      search: params.get('search')?.trim() || undefined,
      limit: params.get('limit') ? Number(params.get('limit')) : undefined,
      cursor: params.get('cursor'),
    });
    return jsonResponse(
      { data: page.rows.map(toGraphSummary), nextCursor: page.nextCursor, total: page.total },
      200,
      NO_STORE,
    );
  });
}

/** Create a graph by hand. Always lands as a `draft`: publishing is its own verb. */
export async function POST(request: Request): Promise<Response> {
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const created = createMine({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, body);
    return ok(toGraphDetail(created), 201, NO_STORE);
  });
}
