import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  deleteAirport,
  getAirport,
  updateAirport,
  type UpdateAirportInput,
} from '@/lib/egress/airports/crud';
import { guardAirports, noContent, requireAirportOr404 } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: one airport.
 *
 * All three handlers run behind `withAdmin`; the refusal bodies of a guest or a member carry
 * no airport field at all (the guard answers before this module's code runs).
 */

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/** `200 {data: AirportPublic}` with the redacted hint, or `404` for an unknown id. */
export async function GET(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    return guardAirports(() => ok(getAirport(id)));
  });
}

/**
 * Partial update. Omitted fields keep their stored value.
 *
 * Body: any subset of `{name, subscriptionUrl, enabled, autoSync, syncIntervalMin}`.
 * Leaving `subscriptionUrl` out keeps the stored ciphertext untouched - re-sealing an
 * unchanged secret on every save would make the value churn for no reason. Sending it
 * replaces it (and its hint) after the same URL validation a create runs.
 *
 * @returns `200 {data: AirportPublic}`; `404` for an unknown id; `400` for malformed JSON or
 *   an invalid field (a duplicate name, a blocked URL, an out-of-range interval).
 */
export async function PATCH(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    // `updateAirport` is the single validating boundary and ignores keys it does not read,
    // so a caller cannot smuggle `id`, `nodeCount` or a timestamp in.
    return guardAirports(() =>
      ok(updateAirport(id, parsed.body as unknown as UpdateAirportInput)),
    );
  });
}

/**
 * Delete an airport and everything that belongs to it: its nodes, its sync history, its
 * rotation cursor and its provider bindings.
 *
 * @returns `204` (no body) or `404` for an unknown id - the same 404 any other unreadable
 *   identifier gets, so a delete cannot be used to probe which airports existed.
 */
export async function DELETE(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    return guardAirports(() => {
      deleteAirport(id);
      return noContent();
    });
  });
}
