import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  getProviderEgressPublic,
  putProviderEgress,
  type ProviderEgressInput,
} from '@/lib/egress/binding';
import { getProvider } from '@/lib/providers';
import { guardAirports } from '../../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: how one provider leaves the building.
 *
 * Both handlers run behind `withAdmin` and answer `404` for an unknown provider - the binding
 * cannot be read or written for a row that does not exist, so a stale console tab learns that
 * instead of silently creating an orphan binding.
 *
 * `ProviderEgressPublic` names the airports and counts their nodes; it never contains a node
 * address or a subscription URL.
 */

interface ProviderRouteContext {
  params: Promise<{ id: string }>;
}

/** `200 {data: ProviderEgressPublic}`; an unbound provider reads as `mode:'direct'`. */
export async function GET(request: Request, context: ProviderRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    if (!getProvider(id)) return fail('provider not found', 404);
    return guardAirports(() => ok(getProviderEgressPublic(id)));
  });
}

/**
 * Replace a provider's egress binding.
 *
 * Body: `{mode, strategy?, airportIds?, pinnedNodeId?, allowDirectFallback?}` - the whole
 * binding, so a `PUT` is a full statement of intent rather than a merge of whatever was there.
 * `mode:'airport'` with no airport is a `400`: that state looks bound in the console while
 * every request still leaves from the server IP, which is the single most misleading thing
 * this feature could do.
 *
 * @returns `200 {data: ProviderEgressPublic}`; `404` for an unknown provider; `400` for an
 *   unknown strategy, an unknown airport/pinned node, an empty pool with `mode:'airport'`, or
 *   malformed JSON.
 */
export async function PUT(request: Request, context: ProviderRouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    if (!getProvider(id)) return fail('provider not found', 404);
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardAirports(() =>
      ok(putProviderEgress(id, parsed.body as unknown as ProviderEgressInput)),
    );
  });
}
