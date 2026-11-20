import { downloadResponse, withAgentMember } from '@/lib/agent/http';
import { exportGenePack } from '@/lib/agent/gene/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function datestamp(now: Date): string {
  return now.toISOString().slice(0, 10).replaceAll('-', '');
}

/** Download the member's published genes as a portable pack; never cacheable. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (_incoming, auth) => {
    const now = new Date();
    const pack = exportGenePack(auth.user.id, now.getTime());
    return downloadResponse(
      JSON.stringify(pack, null, 2),
      `aragon-genes-${datestamp(now)}.json`,
      'application/json; charset=utf-8',
    );
  });
}
