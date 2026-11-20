import { ok } from '@/lib/api-helpers';
import { validationError } from '@/lib/agent/errors';
import { listGeneRevisions, rollbackGene } from '@/lib/agent/gene/repository';
import { readBody, withAgentMember } from '@/lib/agent/http';
import { keyNamesOf, toGeneDto, toRevisionDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** The last ten revisions of a gene, newest first. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, (_incoming, auth) =>
    ok(listGeneRevisions(auth.user.id, id).map(toRevisionDto)),
  );
}

/** `{ revision }`: roll back by writing that content as a new revision (history is kept). */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const revision = body.revision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
      throw validationError('revision', 'revision must be a positive integer');
    }
    const gene = rollbackGene(auth.user.id, id, revision, { actor: 'user' });
    return ok(toGeneDto(gene, keyNamesOf(auth.user.id)));
  });
}
