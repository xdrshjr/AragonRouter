import { ok, withAdmin } from '@/lib/api-helpers';
import { runPatrolNow } from '@/lib/provider-credentials';
import { guardCredentials } from '../../credentials/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface PatrolRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * "Run patrol now": check up to 10 keys of this provider right away, whatever its
 * interval or switch. Answers `{data: {summary}}`; `409` when a patrol of this provider is
 * already running. Takes no body.
 */
export async function POST(request: Request, context: PatrolRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    return guardCredentials(async () => ok({ summary: await runPatrolNow(id) }));
  });
}
