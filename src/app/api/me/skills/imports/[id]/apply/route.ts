import { ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readOptionalSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { applyImportJob } from '@/lib/agent/skills/import/jobs';
import { getMemberSkill, type SkillActor } from '@/lib/agent/skills/service';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The freshly created skill is member-private: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

/** Optional overrides of the compiled draft; both are re-validated by the service. */
function readPatch(body: Record<string, unknown>): { slug?: string; name?: string } {
  const patch: { slug?: string; name?: string } = {};
  if (body.slug !== undefined) {
    if (typeof body.slug !== 'string') throw skillValidationError('slug', 'slug must be a string');
    patch.slug = body.slug;
  }
  if (body.name !== undefined) {
    if (typeof body.name !== 'string') throw skillValidationError('name', 'name must be a string');
    patch.name = body.name;
  }
  return patch;
}

/**
 * Turn a finished import into a real `draft` skill and answer with the full detail, so the
 * console can open the editor without a second round trip.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const patch = readPatch(await readOptionalSkillBody(incoming));
    const created = applyImportJob(auth.user.id, id, patch);
    return ok(getMemberSkill(actorOf(auth), created.skillId), 201, NO_STORE);
  });
}
