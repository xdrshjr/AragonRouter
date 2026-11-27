import { fail, okList, withAdmin } from '@/lib/api-helpers';
import { listRequestLogs, parseCursor } from '@/lib/logs';
import { CAPABILITY_IDS, isCapabilityId } from '@/lib/media/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C8: paginated request log.
 * Query: `limit` (default 50, max 200), `cursor=<created_at>|<id>`,
 * `status`, `model` (plus optional `protocol`, `path`, `apiKeyId`, `egressAirportId`,
 * `egressNodeId`). The media plane adds `capability` (one of the six capability ids; anything
 * else is a `400`) and `userId` (rows logged for that account, whichever way it called).
 * C-TRACE adds `traceId`, the exact filter behind the forensics entry point.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const url = new URL(request.url);
    const cursorParam = url.searchParams.get('cursor');
    if (cursorParam && !parseCursor(cursorParam)) {
      return fail('cursor must have the form <created_at>|<id>', 400);
    }
    const capability = url.searchParams.get('capability')?.trim() || null;
    if (capability !== null && !isCapabilityId(capability)) {
      return fail(`capability must be one of ${CAPABILITY_IDS.join(', ')}`, 400);
    }
    const result = listRequestLogs({
      limit: url.searchParams.get('limit'),
      cursor: cursorParam,
      status: url.searchParams.get('status'),
      model: url.searchParams.get('model'),
      protocol: url.searchParams.get('protocol'),
      path: url.searchParams.get('path'),
      apiKeyId: url.searchParams.get('apiKeyId'),
      // C-EGRESS: the exit a request actually took, so an operator can follow one airport (or
      // one node) through the log instead of guessing from the egress node name.
      egressAirportId: url.searchParams.get('egressAirportId'),
      egressNodeId: url.searchParams.get('egressNodeId'),
      capability,
      userId: url.searchParams.get('userId'),
      // C-TRACE: "which log row owns this trace" - the reverse of the column on every row.
      traceId: url.searchParams.get('traceId'),
      includeCredentials: true,
    });
    return okList(result.data, result.nextCursor);
  });
}
