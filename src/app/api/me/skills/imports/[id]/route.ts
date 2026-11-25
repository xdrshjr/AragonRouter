import { ok } from '@/lib/api-helpers';
import { skillNotFoundError } from '@/lib/agent/skills/errors';
import { withSkillMember } from '@/lib/agent/skills/http';
import { cancelImportJob, getImportJob } from '@/lib/agent/skills/import/jobs';
import { toSkillImportDto } from '@/lib/agent/skills/dto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Import jobs belong to one member: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/** One import job; a job that is not the caller's reads as not found, never as forbidden. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (_incoming, auth) => {
    const job = getImportJob(auth.user.id, id);
    if (!job) throw skillNotFoundError('import job');
    return ok(toSkillImportDto(job), 200, NO_STORE);
  });
}

/** Cancel a job that is still queued or running; a finished job answers `SKILL_CONFLICT`. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (_incoming, auth) => {
    cancelImportJob(auth.user.id, id);
    return ok({ deleted: true }, 200, NO_STORE);
  });
}
