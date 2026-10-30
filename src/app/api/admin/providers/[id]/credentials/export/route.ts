import { withAdmin } from '@/lib/api-helpers';
import { exportCredentialsCsv, exportFileName } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Metadata of the matching keys as a CSV attachment (`status`, `search` as for the list;
 * at most 2000 rows). Masked keys only. The file name is built from the provider id, never
 * from a name an operator typed.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const csv = exportCredentialsCsv(id, {
        status: query.get('status'),
        search: query.get('search'),
      });
      return new Response(csv, {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${exportFileName(id)}"`,
          'cache-control': 'no-store',
        },
      });
    });
  });
}
