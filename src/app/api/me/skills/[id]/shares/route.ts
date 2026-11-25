import { ok, okList } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { mintShare, revokeShareLink, sharesOf, type SkillActor } from '@/lib/agent/skills/service';
import type { CreateShareInput } from '@/lib/agent/skills/shares';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Share links are credentials: no response about them may ever be cached. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

/** Range checks stay in `createShare`; this only rejects a value of the wrong shape. */
function readShareInput(body: Record<string, unknown>): CreateShareInput {
  const input: CreateShareInput = {};
  if (body.expiresInDays !== undefined) {
    if (typeof body.expiresInDays !== 'number' || !Number.isInteger(body.expiresInDays)) {
      throw skillValidationError('expiresInDays', 'expiresInDays must be an integer');
    }
    input.expiresInDays = body.expiresInDays;
  }
  if (body.maxUses !== undefined) {
    if (body.maxUses !== null && (typeof body.maxUses !== 'number' || !Number.isInteger(body.maxUses))) {
      throw skillValidationError('maxUses', 'maxUses must be an integer or null');
    }
    input.maxUses = body.maxUses as number | null;
  }
  return input;
}

/** Every link ever minted for this skill, with its hint, use count and revoke time. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (_incoming, auth) => okList(sharesOf(auth.user.id, id)));
}

/** Mint a read-only link: the plaintext token is returned once and never stored. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const minted = mintShare(actorOf(auth), auth.user.id, id, readShareInput(body));
    return ok(minted, 201, NO_STORE);
  });
}

/** Revoke one link by id (`?shareId=`); the row is kept so the console can show it. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (incoming, auth) => {
    const shareId = new URL(incoming.url).searchParams.get('shareId')?.trim() ?? '';
    if (shareId.length === 0) throw skillValidationError('shareId', 'shareId is required');
    return ok(revokeShareLink(actorOf(auth), auth.user.id, id, shareId), 200, NO_STORE);
  });
}
