import { ok, withAdmin } from '@/lib/api-helpers';
import { listAllNodeIds } from '@/lib/egress/nodes/crud';
import { guardAirports, readNodeFilters } from '../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: every node id matching the current filters - the console's "select all M nodes"
 * behind a page of rows.
 *
 * The filters are exactly the ones `GET /api/admin/nodes`-style listing uses (search, health,
 * protocol, enabled, onlyUnhealthy, airportId), read through the same helper, so the selection
 * and the page it was made from can never disagree.
 *
 * `truncated` is true when the match exceeded the kernel's cap of 5000 ids; the console then
 * offers a narrower filter instead of silently acting on a subset. `total` is the true count
 * either way.
 *
 * @returns `200 {data:{ids, total, truncated}}`; `400` for an unreadable `enabled` value.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () =>
    guardAirports(() => {
      const query = new URL(request.url).searchParams;
      return ok(listAllNodeIds(readNodeFilters(query)));
    }),
  );
}
