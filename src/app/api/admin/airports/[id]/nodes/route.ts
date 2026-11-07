import { fail, ok, okList, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { createNode, listNodes } from '@/lib/egress/nodes/crud';
import { guardAirports, readNodeFilters, requireAirportOr404 } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-EGRESS: the nodes of one airport.
 *
 * Both handlers run behind `withAdmin` and address the nodes through their airport, so a node
 * of another subscription is never reachable from this path. `AirportNodePublic` shows the
 * credential only as `credentialHint` (`••••abcd`) and the parameters only as the whitelisted
 * key/value map - never a password, a UUID or a private key.
 */

/**
 * One page of nodes in `position` order (the order an egress plan would use).
 *
 * Query: `search` (name or server), `health`, `protocol`, `enabled`, `onlyUnhealthy`
 * (`degraded` + `failing`), `limit`, `cursor` (`<position>|<id>`).
 *
 * @returns `200 {data: AirportNodePublic[], nextCursor}`; `404` for an unknown airport.
 */
export async function GET(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    return guardAirports(() => {
      const query = new URL(request.url).searchParams;
      const page = listNodes(readNodeFilters(query, id));
      return okList(page.data, page.nextCursor);
    });
  });
}

/**
 * Add one node by hand (`source:'manual'`).
 *
 * Body: `{name, protocol, server, port, credential?, params?, transport?, security?, sni?,
 * enabled?}`. A manual node survives every later sync: the subscription diff only ever looks
 * at `source='subscription'` rows. A protocol the running engine cannot dial is accepted as
 * `health:'unsupported'` (a subscription mixing protocols is normal, not an error).
 *
 * @returns `201 {data: AirportNodePublic}`; `400` for an invalid field or an endpoint this
 *   airport already has; `404` for an unknown airport.
 */
export async function POST(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardAirports(() => ok(createNode({ airportId: id, raw: parsed.body }), 201));
  });
}
