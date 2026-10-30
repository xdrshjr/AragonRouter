import { ok, withAdmin } from '@/lib/api-helpers';
import { getCredentialUsage } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Usage of the pool and of each key, from the request log. Query: `window=1h|24h|7d`
 * (default 24h), `credentialId` (adds that key's own series), `fresh=1` (skip the 15 s
 * cache). A request counts for the key that finally served it (or failed last).
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      return ok(
        getCredentialUsage(id, {
          window: query.get('window'),
          credentialId: query.get('credentialId'),
          fresh: query.get('fresh') === '1',
        }),
      );
    });
  });
}
