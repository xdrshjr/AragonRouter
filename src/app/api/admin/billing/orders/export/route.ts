import { withAdmin } from '@/lib/api-helpers';
import {
  buildOrdersCsv,
  describeFilters,
  exportFileName,
  recordExport,
} from '@/lib/billing/export';
import { billingGuard, csvDownload, readIntParam, readParam } from '@/lib/billing/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Orders as a CSV attachment (at most 5000 rows). Same filters as the list:
 * `?status=&provider=&userId=&q=&from=&to=&needsAttention=1`.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (incoming, auth) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const filter = {
        userId: readParam(url, 'userId'),
        status: readParam(url, 'status'),
        provider: readParam(url, 'provider'),
        q: readParam(url, 'q'),
        from: readIntParam(url, 'from'),
        to: readIntParam(url, 'to'),
        needsAttention: readParam(url, 'needsAttention') === '1',
      };
      const result = buildOrdersCsv(filter);
      recordExport('orders', result, describeFilters(filter), auth.user.id);
      return csvDownload(result.csv, exportFileName('orders'), result.truncated);
    }),
  );
}
