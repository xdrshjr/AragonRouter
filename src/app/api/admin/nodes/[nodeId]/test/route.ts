import { fail, ok, withAdmin } from '@/lib/api-helpers';
import {
  beginProbe,
  endProbe,
  isProbeRunning,
  testNode,
} from '@/lib/egress/nodes/probe';
import { guardAirports } from '../../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The 409 of a double click: the same node is already being measured by this process. */
const PROBE_BUSY = 'a test for this node is already running';

interface NodeRouteContext {
  params: Promise<{ nodeId: string }>;
}

/**
 * C-EGRESS: test one node and book the result.
 *
 * The in-flight set is what makes the console's "test" button safe to click twice: a second
 * click answers `409` instead of dialing the same endpoint again. `beginProbe`/`endProbe` wrap
 * the probe in `try/finally` so a thrown error (an unknown id, a database fault) cannot leave
 * the node marked as "running" forever.
 *
 * A probe never changes `enabled`: a node whose host is briefly unreachable must not silently
 * disappear from the pool the operator configured. `health:null` means "could not be
 * measured" (the core is not running, or the protocol needs it) and records nothing.
 *
 * @returns `200 {data:{ok, latencyMs, health, message, checkedAt}}`; `409` when a test of this
 *   node is already running; `404` for an unknown id.
 */
export async function POST(request: Request, context: NodeRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { nodeId } = await context.params;
    if (isProbeRunning(nodeId)) return fail(PROBE_BUSY, 409);
    beginProbe(nodeId);
    try {
      return await guardAirports(async () => {
        const result = await testNode(nodeId);
        return ok({
          ok: result.ok,
          latencyMs: result.latencyMs,
          health: result.health,
          message: result.message,
          checkedAt: new Date().toISOString(),
        });
      });
    } finally {
      endProbe(nodeId);
    }
  });
}
