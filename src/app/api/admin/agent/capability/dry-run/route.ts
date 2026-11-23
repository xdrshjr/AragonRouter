import { ok } from '@/lib/api-helpers';
import { readCapabilityDryRun, runCapabilityDryRun } from '@/lib/agent/capability/dry-run';
import { readBody, withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the router would add for one sentence and one kind of client: hits, executor, usable
 * capabilities, the rendered block with a placeholder pass, and `chain`, the gates a real request
 * has to pass. By default it is read-only: it calls no model, mints no credential, remembers
 * nothing and counts nothing. With `askFast: true` it makes exactly one real fast-model call
 * (and adds `intake`): that call is rate limited (`429 AGENT_RATE_LIMITED`) and still books no
 * quota, no activity row and no triage guard state.
 */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming) =>
    ok(await runCapabilityDryRun(readCapabilityDryRun(await readBody(incoming)), incoming)),
  );
}
