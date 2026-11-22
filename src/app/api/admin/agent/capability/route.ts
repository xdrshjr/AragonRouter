import { ok } from '@/lib/api-helpers';
import { capabilitySnapshot } from '@/lib/agent/capability/admin';
import { withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The "Capability awareness" tab in one read: settings, coverage of the six capabilities,
 * what was offered and followed, executors, counters and warnings. Settings are written
 * through `PATCH /api/admin/agent/config`, which clamps them.
 *
 * @returns `200 {data: CapabilityAdminSnapshot}`; `days` is 7 or 30 (anything else reads as 7).
 */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const days = Number(new URL(incoming.url).searchParams.get('days'));
    return ok(capabilitySnapshot(incoming, days));
  });
}
