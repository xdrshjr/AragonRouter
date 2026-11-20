import { okList } from '@/lib/api-helpers';
import { readChoice, readPage, withAgentMember } from '@/lib/agent/http';
import { listRuns } from '@/lib/agent/runs';
import { keyNamesOf, toRunDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KINDS = ['inject', 'reflection', 'learn', 'command', 'maintenance'] as const;
const STATUSES = ['ok', 'advice', 'empty', 'skipped', 'failed', 'dropped', 'timeout', 'invalid_output'] as const;

/** The member's activity stream: ids, counts and codes, never conversation text. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const page = readPage(params);
    const result = listRuns({
      userId: auth.user.id,
      kind: readChoice(params, 'kind', KINDS) ?? null,
      status: readChoice(params, 'status', STATUSES) ?? null,
      limit: page.limit,
      cursor: page.cursor,
    });
    const keys = keyNamesOf(auth.user.id);
    return okList(result.rows.map((run) => toRunDto(run, keys)), result.nextCursor);
  });
}
