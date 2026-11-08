import { jsonResponse, withAdmin } from '@/lib/api-helpers';
import { listCredentialIds } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Ids of every credential matching `status` and `search` (the "select all N matching"
 * action). Response: `{data: {ids, total, truncated, breakdown?}}`; `truncated` only when
 * the match exceeds the pool limit of 2000, so it cannot happen on a full pool.
 *
 * `breakdown` (`{invalid, exhausted, error}`) is returned for `status=failed` only: it is
 * what the one-click cleanup dialog shows, and it is counted with the same `WHERE` as
 * `ids`, so its three numbers add up to `total`.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const scope = listCredentialIds(id, {
        status: query.get('status'),
        search: query.get('search'),
      });
      return jsonResponse({ data: scope });
    });
  });
}
