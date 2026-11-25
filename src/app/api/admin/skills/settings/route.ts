import { ok } from '@/lib/api-helpers';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import { settingsView, updateSkillConfig } from '@/lib/agent/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The library's switches, its budget warning, the capacity counters and the fast model label. */
export async function GET(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (_incoming, auth) => ok(settingsView(auth.user.id)));
}

/** Merge a `Partial<SkillConfig>` into `agent_config` and answer the whole view again. */
export async function PUT(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming) => {
    const patch = await readSkillBody(incoming);
    return ok(updateSkillConfig(patch));
  });
}
