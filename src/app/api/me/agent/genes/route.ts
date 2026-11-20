import { ok, okList } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { createGene, listGenes } from '@/lib/agent/gene/repository';
import { assertNotDisabled, readChoice, readPage, withAgentMember } from '@/lib/agent/http';
import { readGeneInput } from '@/lib/agent/member-input';
import { readBody } from '@/lib/agent/http';
import { keyNamesOf, toGeneDto, toGeneListItem } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUSES = ['candidate', 'published', 'archived'] as const;
const TYPES = ['knowledge', 'skill'] as const;
const SORTS = ['updated', 'served', 'score'] as const;
const SCOPES = ['user', 'key'] as const;

/** The member's genes (no bodies), filtered by status, type, scope and text. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const page = readPage(params);
    const scope = readChoice(params, 'scope', SCOPES);
    const result = listGenes(auth.user.id, {
      status: readChoice(params, 'status', STATUSES),
      type: readChoice(params, 'type', TYPES),
      scope: scope ? { kind: scope } : undefined,
      q: params.get('q')?.trim() || undefined,
      sort: readChoice(params, 'sort', SORTS),
      limit: page.limit,
      cursor: page.cursor,
    });
    const keys = keyNamesOf(auth.user.id);
    return okList(result.rows.map((gene) => toGeneListItem(gene, keys)), result.nextCursor);
  });
}

/** Write a gene by hand: it is published at once and carries no probation. */
export async function POST(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    assertNotDisabled(auth.user.id);
    const input = readGeneInput(auth.user.id, await readBody(incoming));
    const gene = createGene(auth.user.id, input, {
      limits: { perUserCap: loadAgentConfig().gene.perUserCap },
      actor: 'user',
    });
    return ok(toGeneDto(gene, keyNamesOf(auth.user.id)), 201);
  });
}
