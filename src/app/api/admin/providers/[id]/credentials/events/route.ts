import { okList, withAdmin } from '@/lib/api-helpers';
import { listCredentialEvents } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The whole pool's timeline, newest first. Query: `limit` (<= 200, default 50), `cursor`,
 * `kind`. Events outlive their credential: a deleted key keeps its label snapshot.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const page = listCredentialEvents(
        { providerId: id },
        { limit: query.get('limit'), cursor: query.get('cursor'), kind: query.get('kind') },
      );
      return okList(page.data, page.nextCursor);
    });
  });
}
