import { ok, okList } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import {
  getAdminSkill,
  mintShare,
  revokeShareLink,
  sharesOf,
  type SkillActor,
} from '@/lib/agent/skills/service';
import type { CreateShareInput } from '@/lib/agent/skills/shares';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** `withSkillAdmin` has already proven an active administrator, so the actor is never a member. */
function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: true };
}

/**
 * Share links live under the owner, so the row is read first: `ownerUserId === null` means the
 * platform library, a user id means that member's library.
 */
function ownerOf(actor: SkillActor, id: string): string | null {
  return getAdminSkill(actor, id).ownerUserId;
}

function readCount(value: unknown, field: string): number {
  if (typeof value !== 'number') {
    throw new SkillError('SKILL_VALIDATION', `${field} must be a number`, { field });
  }
  return value;
}

/** Only the optional parts are read here; the ranges are the service's business. */
function readShareInput(body: Record<string, unknown>): CreateShareInput {
  const input: CreateShareInput = {};
  if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
    input.expiresInDays = readCount(body.expiresInDays, 'expiresInDays');
  }
  if (body.maxUses !== undefined && body.maxUses !== null) {
    input.maxUses = readCount(body.maxUses, 'maxUses');
  }
  return input;
}

function readShareId(request: Request): string {
  const shareId = new URL(request.url).searchParams.get('shareId');
  if (shareId === null || shareId.trim().length === 0) {
    throw new SkillError('SKILL_VALIDATION', 'shareId is required', { field: 'shareId' });
  }
  return shareId.trim();
}

/** The links of one skill: hints only, never a token that is still usable. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, (_incoming, auth) => {
    return okList(sharesOf(ownerOf(actorOf(auth), id), id));
  });
}

/** Mint one read-only link; the plaintext token is in this answer only and is never stored. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const actor = actorOf(auth);
    const minted = mintShare(actor, ownerOf(actor, id), id, readShareInput(body));
    return ok(minted, 201);
  });
}

/** Revoke one link; it answers 404 from then on, exactly like an unknown token. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const shareId = readShareId(incoming);
    const actor = actorOf(auth);
    return ok(revokeShareLink(actor, ownerOf(actor, id), id, shareId));
  });
}
