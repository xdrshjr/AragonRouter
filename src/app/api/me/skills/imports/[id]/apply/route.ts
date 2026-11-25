import { ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readOptionalSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { applyImportJob, type ImportApplyMode } from '@/lib/agent/skills/import/jobs';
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

/** `create` (default) writes a new row; `refresh` rewrites the one an earlier import made. */
function readMode(value: unknown): ImportApplyMode {
  if (value === undefined || value === null) return 'create';
  if (value === 'create' || value === 'refresh') return value;
  throw skillValidationError('mode', "mode must be 'create' or 'refresh'");
}

/** Optional overrides of the compiled draft; all three are re-validated by the service. */
function readPatch(
  body: Record<string, unknown>,
): { slug?: string; name?: string; mode: ImportApplyMode } {
  const patch: { slug?: string; name?: string; mode: ImportApplyMode } = {
    mode: readMode(body.mode),
  };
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
 *
 * 201 for a create, 200 for a refresh: the second one updated an existing row, and a 201 there
 * would tell the client that something new was made (spec R2 C-23).
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const patch = readPatch(await readOptionalSkillBody(incoming));
    const applied = applyImportJob(auth.user.id, id, patch);
    const status = applied.mode === 'refresh' ? 200 : 201;
    return ok(getMemberSkill(actorOf(auth), applied.skillId), status, NO_STORE);
  });
}
