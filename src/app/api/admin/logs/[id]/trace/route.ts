import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { getRequestLog } from '@/lib/logs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-TRACE `GET /api/admin/logs/{id}/trace`: the log row -> trace fallback (spec §7).
 *
 * `/api/admin/logs` already returns `traceId` on every captured row, so this endpoint exists
 * for the two cases that list cannot serve: a bookmarked log id, and a console that was open
 * while the row was written. A row with no trace answers `404 trace_not_captured` - which is
 * a *different* statement from "no such log row" (`404 not found`) and the UI says so.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const row = getRequestLog(id);
    if (!row) return fail('log_not_found', 404);
    if (!row.traceId) return fail('trace_not_captured', 404);
    return ok({ traceId: row.traceId, logId: row.id });
  });
}
