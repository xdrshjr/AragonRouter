import { ok } from '@/lib/api-helpers';
import { validationError } from '@/lib/agent/errors';
import { applyGeneFeedbackDetailed, type GeneFeedbackKind } from '@/lib/agent/gene/feedback';
import { readBody, withAgentMember } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KINDS: readonly GeneFeedbackKind[] = ['helped', 'misleading', 'not_applicable', 'outdated'];

interface Params {
  params: Promise<{ id: string }>;
}

/** `{ kind: helped | misleading | not_applicable | outdated }`: returns the updated stats. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const kind = body.kind as GeneFeedbackKind;
    if (!KINDS.includes(kind)) throw validationError('kind', `kind must be one of ${KINDS.join(', ')}`);
    const { gene, autoArchived } = applyGeneFeedbackDetailed(auth.user.id, id, kind);
    return ok({ stats: gene.stats, status: gene.status, needsReview: gene.needsReview, autoArchived });
  });
}
