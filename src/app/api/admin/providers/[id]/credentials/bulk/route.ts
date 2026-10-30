import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { bulkCredentialAction } from '@/lib/provider-credentials';
import { guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Apply one action to up to 500 credentials atomically.
 * Body: `{action: 'enable' | 'disable' | 'delete' | 'reset-health', ids: string[]}`.
 * Ids that are not in this provider are reported in `missing`, never acted on.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() =>
      ok(bulkCredentialAction(id, parsed.body.action, parsed.body.ids)),
    );
  });
}
