import { okList } from '@/lib/api-helpers';
import { listAdminUsers } from '@/lib/agent/admin-service';
import { readChoice, readPage, withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Per-user aggregates only (counts and last activity): never content. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const page = readPage(params);
    const result = listAdminUsers({
      q: params.get('q')?.trim() ?? '',
      sort: readChoice(params, 'sort', ['genes', 'memories', 'activity'] as const) ?? 'activity',
      limit: page.limit ?? 50,
      cursor: page.cursor,
    });
    return okList(result.rows, result.nextCursor);
  });
}
