import { okList } from '@/lib/api-helpers';
import { queryAll } from '@/lib/db';
import { readChoice, readPage, withAgentAdmin } from '@/lib/agent/http';
import { listRuns } from '@/lib/agent/runs';
import { toAdminRunDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KINDS = ['inject', 'reflection', 'learn', 'command', 'maintenance'] as const;
const STATUSES = ['ok', 'advice', 'empty', 'skipped', 'failed', 'dropped', 'timeout', 'invalid_output'] as const;

function usernames(ids: readonly string[]): Map<string, string> {
  if (ids.length === 0) return new Map();
  const marks = ids.map(() => '?').join(',');
  const rows = queryAll<{ id: string; username: string }>(
    `SELECT id, username FROM users WHERE id IN (${marks})`,
    [...ids],
  );
  return new Map(rows.map((row) => [row.id, row.username]));
}

/** Site-wide activity. Advice text and entry names are left out: counts and codes only. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const page = readPage(params);
    const result = listRuns({
      userId: params.get('userId'),
      kind: readChoice(params, 'kind', KINDS) ?? null,
      status: readChoice(params, 'status', STATUSES) ?? null,
      limit: page.limit,
      cursor: page.cursor,
    });
    const names = usernames([...new Set(result.rows.map((run) => run.userId))]);
    const rows = result.rows.map((run) => ({
      ...toAdminRunDto(run),
      userId: run.userId,
      username: names.get(run.userId) ?? null,
    }));
    return okList(rows, result.nextCursor);
  });
}
