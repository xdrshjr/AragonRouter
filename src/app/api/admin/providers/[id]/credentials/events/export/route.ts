import { withAdmin } from '@/lib/api-helpers';
import {
  buildEventsCsv,
  eventsExportFileName,
  listEventsForExport,
} from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The pool's (or one key's) timeline as a CSV attachment, newest first, at most 2000 rows.
 * Query: `credentialId`, `kind`. The file name carries the date only: never a provider or
 * key name. A `credentialId` that belongs to another pool matches nothing.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const events = listEventsForExport(
        { providerId: id, credentialId: query.get('credentialId') || undefined },
        { kind: query.get('kind') },
      );
      return new Response(buildEventsCsv(events), {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${eventsExportFileName()}"`,
          'cache-control': 'no-store',
        },
      });
    });
  });
}
