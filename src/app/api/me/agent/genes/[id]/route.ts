import { ok } from '@/lib/api-helpers';
import { notFoundError } from '@/lib/agent/errors';
import { deleteGene, getGene, updateGene } from '@/lib/agent/gene/repository';
import { readBody, readOptionalBody, requireConfirm, withAgentMember } from '@/lib/agent/http';
import { readGenePatch } from '@/lib/agent/member-input';
import { keyNamesOf, toGeneDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** One gene with its body. A gene that is not yours reads as not found. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, (_incoming, auth) => {
    const gene = getGene(auth.user.id, id);
    if (!gene) throw notFoundError('gene');
    return ok(toGeneDto(gene, keyNamesOf(auth.user.id)));
  });
}

/** Edit a gene; `expectedRevision` turns a concurrent edit into `AGENT_CONFLICT`. */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const { patch, expectedRevision } = readGenePatch(auth.user.id, await readBody(incoming));
    const gene = updateGene(auth.user.id, id, patch, { actor: 'user', expectedRevision });
    return ok(toGeneDto(gene, keyNamesOf(auth.user.id)));
  });
}

/** Delete a gene and its revisions (`{ "confirm": true }`). Always allowed. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    requireConfirm(await readOptionalBody(incoming));
    deleteGene(auth.user.id, id);
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
