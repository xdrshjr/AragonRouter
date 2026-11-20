import { ok } from '@/lib/api-helpers';
import { configView } from '@/lib/agent/admin-service';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { writeAudit } from '@/lib/agent/audit';
import { readBody, withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The full agent configuration plus the environment switch and the breaker summary. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => ok(configView(loadAgentConfig())));
}

/**
 * Deep-merge a partial configuration. The merged result is clamped as a whole, so an
 * out-of-range value lands on the nearest bound instead of failing; the audit row names only
 * the changed top-level keys.
 */
export async function PATCH(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const patch = await readBody(incoming);
    const saved = saveAgentConfig(mergeAgentConfig(loadAgentConfig(), patch));
    writeAudit(auth.user.id, 'config_update', null, Object.keys(patch).sort().join(','));
    return ok(configView(saved));
  });
}
