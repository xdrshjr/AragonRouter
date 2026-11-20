import { ok } from '@/lib/api-helpers';
import { notFoundError } from '@/lib/agent/errors';
import { readBody, readOptionalBody, requireConfirm, withAgentMember } from '@/lib/agent/http';
import { readMemoryPatch } from '@/lib/agent/member-input';
import { deleteMemory, getMemory, updateMemory } from '@/lib/agent/memory/repository';
import { keyNamesOf, toMemoryDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** One memory. A memory that is not yours reads as not found. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, (_incoming, auth) => {
    const memory = getMemory(auth.user.id, id);
    if (!memory) throw notFoundError('memory');
    return ok(toMemoryDto(memory, keyNamesOf(auth.user.id)));
  });
}

/** Edit a memory; a changed body that matches another memory answers `AGENT_CONFLICT`. */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const patch = readMemoryPatch(auth.user.id, await readBody(incoming));
    const memory = updateMemory(auth.user.id, id, patch);
    return ok(toMemoryDto(memory, keyNamesOf(auth.user.id)));
  });
}

/** Delete a memory (`{ "confirm": true }`). Always allowed. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    requireConfirm(await readOptionalBody(incoming));
    deleteMemory(auth.user.id, id);
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
