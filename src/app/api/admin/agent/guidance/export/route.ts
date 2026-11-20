import { downloadResponse, withAgentAdmin } from '@/lib/agent/http';
import { exportGuidancePack } from '@/lib/agent/guidance/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function datestamp(now: Date): string {
  return now.toISOString().slice(0, 10).replaceAll('-', '');
}

/** Download every entry as a portable pack; never cacheable. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => {
    const now = new Date();
    return downloadResponse(
      JSON.stringify(exportGuidancePack(now.getTime()), null, 2),
      `aragon-guidance-${datestamp(now)}.json`,
      'application/json; charset=utf-8',
    );
  });
}
