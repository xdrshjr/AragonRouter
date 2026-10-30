import { okList, withAdmin } from '@/lib/api-helpers';
import { listCredentialEvents } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One credential's timeline, newest first (`limit`, `cursor`, `kind` as for the pool).
 * The credential does not have to exist any more: a deleted key's history stays readable.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id, credentialId = '' } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const page = listCredentialEvents(
        { providerId: id, credentialId },
        { limit: query.get('limit'), cursor: query.get('cursor'), kind: query.get('kind') },
      );
      return okList(page.data, page.nextCursor);
    });
  });
}
