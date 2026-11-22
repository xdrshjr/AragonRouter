import { withAdmin } from '@/lib/api-helpers';
import {
  buildSubscriptionsCsv,
  describeFilters,
  exportFileName,
  recordExport,
} from '@/lib/billing/export';
import { billingGuard, csvDownload, readParam } from '@/lib/billing/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Members with their plan as a CSV attachment (at most 5000 rows). Same filters as the list:
 * `?plan=&status=&q=&usage=exhausted`. Administrator accounts are never exported.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (incoming, auth) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const filter = {
        plan: readParam(url, 'plan'),
        status: readParam(url, 'status'),
        q: readParam(url, 'q'),
        usage: readParam(url, 'usage'),
      };
      const result = buildSubscriptionsCsv(filter);
      recordExport('subscriptions', result, describeFilters(filter), auth.user.id);
      return csvDownload(result.csv, exportFileName('subscriptions'), result.truncated);
    }),
  );
}
