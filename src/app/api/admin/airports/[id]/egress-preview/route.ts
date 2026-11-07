import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { previewEgressPlan } from '@/lib/egress/binding';
import { getProvider } from '@/lib/providers';
import { guardAirports, requireAirportOr404 } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-EGRESS: what the next request to one provider would try ("Preview egress").
 *
 * Zero side effects on purpose: no cursor is advanced, no failure counter moves, no node is
 * dialed and no upstream is contacted. The answer lists the ordered nodes (`ordered`) plus the
 * counted reasons the rest was left out (`excluded`), which is the only way an operator can
 * tell "my airport is empty" from "my node is unsupported" without reading the database.
 *
 * `providerId` is required (there is no meaningful default plan), and the airport in the path
 * has to exist even though the plan is derived from the binding: a deep link to a deleted
 * airport must answer 404 rather than a plan that has nothing to do with the URL.
 *
 * @returns `200 {data: EgressPlanPreview}`; `400` without `providerId`; `404` for an unknown
 *   airport or provider.
 */
export async function GET(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    const providerId = new URL(request.url).searchParams.get('providerId')?.trim() ?? '';
    if (providerId.length === 0) return fail('providerId is required', 400);
    if (!getProvider(providerId)) return fail('provider not found', 404);
    return guardAirports(() => ok(previewEgressPlan(providerId)));
  });
}
