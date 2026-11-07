import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { syncAirport } from '@/lib/egress/subscribe/sync';
import {
  actionContext,
  guardAirports,
  parseOptionalBody,
  requireAirportOr404,
} from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The one error string the sync kernel uses for "the body parsed but held no usable node".
 *
 * §5.2 of the design splits the two subscription failures: an unrecognizable body is the
 * caller's problem (400), a fetch that did not answer is the subscription's (502). The kernel
 * folds both into `report.error`, so the split has to be read back off that message.
 */
const UNRECOGNIZED_FORMAT = 'unrecognized subscription format';

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-EGRESS: sync one airport now (`{dryRun?: boolean}`, both fields optional).
 *
 * A dry run writes no node and no traffic snapshot, but it *does* leave a run row: "I clicked
 * preview and nothing was recorded" makes an incident impossible to reconstruct. The caller
 * is told which run it was, so the history is reachable from the report alone.
 *
 * Failure semantics:
 *  - a sync already running for this airport -> `409` (the kernel holds a per-airport lock);
 *  - a subscription that answered with garbage   -> `400 unrecognized subscription format`;
 *  - a subscription that could not be fetched    -> `502` with the redacted reason.
 *
 * The report itself never enters a failure body: only its already-redacted `error` message
 * travels. A report that carries an exception, a URL or a credential therefore cannot leak.
 *
 * @returns `200 {data: AirportSyncReport}` for a run that did something (a dry run of an empty
 *   but well-formed subscription included), `400`/`404`/`409`/`502` otherwise.
 */
export async function POST(
  request: Request,
  context: AirportRouteContext,
): Promise<Response> {
  return withAdmin(request, async (incoming, auth) =>
    guardAirports(async () => {
      const { id } = await context.params;
      const missing = requireAirportOr404(id);
      if (missing) return missing;
      const parsed = await parseOptionalBody(incoming);
      if (!parsed.ok) return fail(parsed.message, parsed.status);
      const report = await syncAirport({
        airportId: id,
        actor: actionContext(auth),
        dryRun: parsed.body.dryRun === true,
      });
      if (report.status !== 'failed') return ok(report);
      const message = report.error ?? 'subscription sync failed';
      return fail(message, message === UNRECOGNIZED_FORMAT ? 400 : 502);
    }),
  );
}
