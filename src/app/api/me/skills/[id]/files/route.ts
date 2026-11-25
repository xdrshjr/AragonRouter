import { ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { putSkillFile, removeSkillFile, type SkillActor } from '@/lib/agent/skills/service';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Attachment lists are member-private: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

function readString(value: unknown, field: string): string {
  if (typeof value === 'string' && value.trim().length > 0) return value;
  throw skillValidationError(field, `${field} must be a non-empty string`);
}

/** Add or replace one attachment; the whole file index comes back so the editor stays in sync. */
export async function PUT(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const file = {
      path: readString(body.path, 'path'),
      content: readString(body.content, 'content'),
    };
    const files = putSkillFile(actorOf(auth), auth.user.id, id, file);
    return ok(files, 200, NO_STORE);
  });
}

/** Remove one attachment by path (`?path=references/x.md`); the file index comes back. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (incoming, auth) => {
    const path = new URL(incoming.url).searchParams.get('path')?.trim() ?? '';
    if (path.length === 0) throw skillValidationError('path', 'path is required');
    const files = removeSkillFile(actorOf(auth), auth.user.id, id, path);
    return ok(files, 200, NO_STORE);
  });
}
