import { fail, ok, withAdmin } from '@/lib/api-helpers';
import type { AirportProbeOptions, AirportProbeSummary } from '@/lib/egress/nodes/probe';
import { runAirportProbeNow } from '@/lib/egress/patrol';
import { isNodeHealth } from '@/lib/egress/types';
import type { AirportTestSummary } from '@/lib/types';
import { guardAirports, parseOptionalBody, requireAirportOr404 } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AirportRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Probe results are typed `NodeHealth | null` in the kernel (null = "could not tell"), while
 * the wire DTO keeps a plain `NodeHealth`. A row that could not be measured keeps the health
 * the table already had, so `unknown` is the honest fallback here - never `ok`.
 */
function toTestSummary(summary: AirportProbeSummary): AirportTestSummary {
  return {
    ...summary,
    results: summary.results.map((row) => ({
      ...row,
      health: isNodeHealth(row.health) ? row.health : 'unknown',
    })),
  };
}

/**
 * C-EGRESS: "test all" of one airport (`{limit?, onlyEnabled?, onlyUnhealthy?, budgetMs?}`).
 *
 * The budget matters: probing 48 unreachable nodes at 8 s each would hold the request for six
 * minutes. When `budgetMs` runs out (default 20 s, ceiling 30 s) the answer is still `200`,
 * with `truncated:true` and the number of nodes left in `pending`, so the console can call
 * again instead of guessing.
 *
 * @returns `200 {data: AirportTestSummary}`; `404` for an unknown airport; `400` for a body
 *   that is not JSON. A failed probe is a recorded fact, never an error response.
 */
export async function POST(request: Request, context: AirportRouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const missing = requireAirportOr404(id);
    if (missing) return missing;
    const parsed = await parseOptionalBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    // The kernel normalizes and clamps every option (`limit` <= 200, `budgetMs` <= 30 s).
    return guardAirports(async () => {
      const summary = await runAirportProbeNow(id, parsed.body as unknown as AirportProbeOptions);
      return ok(toTestSummary(summary));
    });
  });
}
