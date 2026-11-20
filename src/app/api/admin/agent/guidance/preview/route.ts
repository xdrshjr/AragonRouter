import { ok } from '@/lib/api-helpers';
import { readBody, withAgentAdmin } from '@/lib/agent/http';
import { dryRunGuidance, readDryRunRequest } from '@/lib/agent/guidance/preview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Dry-run: what this model and plan tier would receive for a message. Read-only. */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming) => {
    return ok(dryRunGuidance(readDryRunRequest(await readBody(incoming))));
  });
}
