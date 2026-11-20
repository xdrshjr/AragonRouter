import { ok } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { validationError } from '@/lib/agent/errors';
import { setGeneStatus } from '@/lib/agent/gene/repository';
import { assertNotDisabled, readBody, withAgentMember } from '@/lib/agent/http';
import { keyNamesOf, toGeneDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TARGETS = ['published', 'rejected', 'archived'] as const;

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * `{ to: published | rejected | archived }`: adopt, reject, archive or restore. Illegal moves
 * answer `AGENT_CONFLICT`; only the moves that make content active are blocked while an
 * administrator has paused the member.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const to = body.to as (typeof TARGETS)[number];
    if (!TARGETS.includes(to)) throw validationError('to', `to must be one of ${TARGETS.join(', ')}`);
    if (to === 'published') assertNotDisabled(auth.user.id);
    const gene = setGeneStatus(auth.user.id, id, to, {
      actor: 'user',
      perUserCap: loadAgentConfig().gene.perUserCap,
    });
    return ok(toGeneDto(gene, keyNamesOf(auth.user.id)));
  });
}
