import { ok } from '@/lib/api-helpers';
import { dryRunCapability, readCapabilityDryRun } from '@/lib/agent/capability/dry-run';
import { readBody, withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the router would add for one sentence and one kind of client: hits, executor, usable
 * capabilities and the rendered block with a placeholder pass. Read-only: it calls no model,
 * mints no credential, remembers nothing and counts nothing.
 */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming) =>
    ok(dryRunCapability(readCapabilityDryRun(await readBody(incoming)), incoming)),
  );
}
