import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { restoreCredentials } from '@/lib/provider-credentials';
import {
  actionContext,
  ensureProvider,
  guardCredentials,
  type CredentialsRouteContext,
} from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Undo a delete.
 *
 * Body: `{batchId}` (the id `POST .../bulk {action:'delete'}` and `DELETE .../:id` return)
 * or `{ids: string[]}` (<= 500, scripts and troubleshooting) - exactly one of the two.
 *
 * Answer: `{data: {restored, failed:[{id, reason}]}}`. A partly successful undo is a 200:
 * the operator pressed Undo for a set of keys, and one of them failing (the pool is full,
 * the key was imported again meanwhile) must not take the others down with it. Rows that
 * are no longer in the recycle bin report `not_found`, an elapsed window reports `expired`.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() =>
      ok(restoreCredentials(id, parsed.body, Date.now(), actionContext(auth))),
    );
  });
}
