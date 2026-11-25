import { ok, okList } from '@/lib/api-helpers';
import { skillConflictError, skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { createImportJob, listImportJobs } from '@/lib/agent/skills/import/jobs';
import { enqueue, isCoolingDown } from '@/lib/agent/skills/import/runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Import jobs belong to one member: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function readUrl(body: Record<string, unknown>): string {
  if (typeof body.url !== 'string') throw skillValidationError('url', 'url must be a string');
  return body.url.trim();
}

/** The caller's last twenty imports, newest first. Terminal rows live 30 days. */
export async function GET(request: Request): Promise<Response> {
  return withSkillMember(request, (_incoming, auth) => okList(listImportJobs(auth.user.id)));
}

/**
 * Queue one URL import and return the `queued` row immediately: the work runs after the
 * response, so closing the page loses nothing (spec SK 5.9).
 */
export async function POST(request: Request): Promise<Response> {
  return withSkillMember(request, async (incoming, auth) => {
    const url = readUrl(await readSkillBody(incoming));
    // Three failures in a row are a signal, not bad luck: refuse for the cooldown window.
    if (isCoolingDown(auth.user.id)) {
      throw skillConflictError('imports are paused after repeated failures; try again later');
    }
    const created = createImportJob(auth.user.id, url);
    enqueue(created.job.id, auth.user.id);
    return ok(created.job, 202, NO_STORE);
  });
}
