import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { runBulkAction } from '@/lib/provider-credentials';
import { actionContext, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Apply one action to many credentials atomically.
 * Body: `{action: 'enable' | 'disable' | 'delete' | 'reset-health' | 'set-expiry' |
 * 'clear-expiry', ids?: string[] (<= 500), filter?: {status?, search?}, expectedTotal?,
 * expiresAt?}` - exactly one of `ids` and `filter`. A `filter` must come with the count the
 * operator confirmed (`expectedTotal`); if the pool matches a different number now the
 * answer is `409 {error:{code:'scope_changed', actual}}` and nothing is changed.
 * Ids that are not in this provider are reported in `missing`, never acted on.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id } = await context.params;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() =>
      ok(runBulkAction(id, parsed.body, Date.now(), actionContext(auth))),
    );
  });
}
