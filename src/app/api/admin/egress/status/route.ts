import { ok, withAdmin } from '@/lib/api-helpers';
import { egressStatus } from '@/lib/egress/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: the state of the egress engines, as the `/console/airports` header card shows it.
 *
 * Read-only and cheap: it reports which engine is carrying traffic right now (`builtin` or
 * `core`), the core's pid/version/lane table, the probe target and how many nodes the current
 * engine can and cannot dial. It never starts, stops or reconfigures anything - that is
 * `POST /api/admin/egress/restart`.
 *
 * @returns `200 {data: EgressStatusPayload}` - a stopped core is a state, not an error.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => ok(egressStatus()));
}
