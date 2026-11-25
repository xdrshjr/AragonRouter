import { ok, okList } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import {
  memberRevisions,
  restoreMemberRevision,
  type SkillActor,
} from '@/lib/agent/skills/service';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Revision history is member-private: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

function readRevision(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value;
  throw skillValidationError('revision', 'revision must be a positive integer');
}

/** The last ten revisions of one skill, newest first (bodies are not sent). */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (_incoming, auth) =>
    okList(memberRevisions(actorOf(auth), id)),
  );
}

/** Restore an old revision; it lands as a new revision, so the history is never rewritten. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const restored = restoreMemberRevision(actorOf(auth), id, readRevision(body.revision));
    return ok(restored, 200, NO_STORE);
  });
}
