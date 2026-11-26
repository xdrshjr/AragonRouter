import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { validateDefinition } from '@/lib/agent/graph/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/**
 * Zero-side-effect validation (spec GW §6.1).
 *
 * The editor calls this while typing, so it must not write anything, must not need the graph to
 * exist in a particular state, and must answer every issue rather than the first one: the
 * validation bar shows a count and lets the member jump to each node.
 */
export async function POST(request: Request): Promise<Response> {
  return withGraphMember(request, async (incoming) => {
    const body = await readBody(incoming);
    const validation = validateDefinition(body);
    return ok(
      {
        ok: validation.ok,
        issues: validation.issues.map((issue) => ({
          code: issue.code,
          path: issue.path,
          message: issue.message,
        })),
        stats: validation.stats,
      },
      200,
      NO_STORE,
    );
  });
}
