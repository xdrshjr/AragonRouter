import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { bulkNodes, type BulkInput } from '@/lib/egress/nodes/crud';
import { guardAirports } from '../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: enable, disable or delete many nodes at once (the console's selection bar).
 *
 * Body: `{action:'enable'|'disable'|'delete', ids: string[]}` with at most 500 ids
 * (`BULK_MAX_IDS`); more is a `400`, and so is an empty list or an unknown action. The
 * operation is one transaction, so a batch cannot be applied half-way, and it is idempotent:
 * an id that is already gone counts as affected 0 instead of failing the whole batch - a
 * retry after a timeout must not turn into a 404 for the operator.
 *
 * @returns `200 {data:{affected}}`; `400` for a malformed body, an unknown action or more than
 *   500 ids.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardAirports(() => ok(bulkNodes(parsed.body as unknown as BulkInput)));
  });
}
