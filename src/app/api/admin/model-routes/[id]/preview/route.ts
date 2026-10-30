import { ok, withAdmin } from '@/lib/api-helpers';
import {
  buildRoutePreview,
  readRequestedProtocol,
  respondToRouteError,
  routeNotFound,
} from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ADMIN-ROUTE-API: `POST /api/admin/model-routes/[id]/preview` - the dry run.
 *
 * Answers "which upstream would this route use right now?" without side effects:
 *  - the rotation cursor is **not** advanced (a preview never steals a round-robin turn),
 *  - no failure counter, cooldown or state row is written,
 *  - no upstream is contacted - this module imports no provider/relay code at all.
 *
 * `?protocol=anthropic|openai` selects the pool to describe; without it the pool of the
 * route's primary (first) target is described. A protocol the gateway does not serve is a
 * `400` rather than a silent default.
 *
 * Each candidate reports `eligible` plus a machine `reason` (`target_disabled`,
 * `provider_disabled`, `provider_missing`, `protocol_mismatch`) and a readable `message`,
 * so "this target can never serve this endpoint because the project does not translate
 * between protocols" is visible instead of looking like an empty pool.
 */

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** C-ADMIN-ROUTE-API: `200 {data: {…preview}}`; `404` for an unknown id; `400` bad protocol. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    try {
      const preview = buildRoutePreview(id, readRequestedProtocol(request));
      if (!preview) return routeNotFound();
      return ok(preview);
    } catch (error) {
      return respondToRouteError(error);
    }
  });
}
