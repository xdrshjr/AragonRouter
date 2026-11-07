import { ok, withAdmin } from '@/lib/api-helpers';
import { listSyncRuns } from '@/lib/egress/airports/repository';
import { guardAirports, requireAirportOr404 } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Runs shown when the caller sends no `limit` (the kernel caps anything above 50). */
const DEFAULT_RUN_LIMIT = 20;

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/** `?limit=` as a number, or `undefined` so the kernel's own default applies. */
function readLimit(raw: string | null): number | undefined {
  if (raw === null || raw.trim().length === 0) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * C-EGRESS: the sync history of one airport, newest first.
 *
 * Every run is listed, dry runs included: the row is what makes "who synced this, when and
 * with what result" answerable after the fact, and `actor` says whether a human or `patrol`
 * started it. `limit` is clamped to 50 by the kernel, so a console asking for more simply
 * gets the last 50 runs.
 *
 * @returns `200 {data: AirportSyncRun[]}`; `404` for an unknown airport.
 */
export async function GET(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    return guardAirports(() => {
      const limit = readLimit(new URL(request.url).searchParams.get('limit'));
      return ok(listSyncRuns(id, limit ?? DEFAULT_RUN_LIMIT));
    });
  });
}
