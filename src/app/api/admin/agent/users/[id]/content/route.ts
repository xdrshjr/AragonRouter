import { okList } from '@/lib/api-helpers';
import { getAdminUser } from '@/lib/agent/admin-service';
import { writeAudit } from '@/lib/agent/audit';
import { AgentError, notFoundError } from '@/lib/agent/errors';
import { listGenes } from '@/lib/agent/gene/repository';
import { readChoice, readPage, withAgentAdmin } from '@/lib/agent/http';
import { listMemories } from '@/lib/agent/memory/repository';
import { keyNamesOf, toGeneDto, toMemoryDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Show one user's gene or memory content to an administrator. Needs the header
 * `x-aragon-reveal: confirm`, and every successful call writes a `content_reveal` audit row
 * that the user can see (time only) under their privacy settings.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, (incoming, auth) => {
    if (!getAdminUser(id)) throw notFoundError('user');
    if (incoming.headers.get('x-aragon-reveal') !== 'confirm') {
      throw new AgentError('AGENT_CONFIRM_REQUIRED', 'viewing content needs the x-aragon-reveal: confirm header');
    }
    const search = new URL(incoming.url).searchParams;
    const kind = readChoice(search, 'kind', ['genes', 'memories'] as const) ?? 'genes';
    const page = readPage(search);
    const keys = keyNamesOf(id);
    writeAudit(auth.user.id, 'content_reveal', id, kind);
    if (kind === 'memories') {
      const result = listMemories(id, { limit: page.limit, cursor: page.cursor });
      return okList(result.rows.map((row) => toMemoryDto(row, keys)), result.nextCursor);
    }
    const result = listGenes(id, { limit: page.limit, cursor: page.cursor });
    return okList(result.rows.map((row) => toGeneDto(row, keys)), result.nextCursor);
  });
}
