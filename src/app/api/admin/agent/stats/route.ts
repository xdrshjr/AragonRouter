import { ok } from '@/lib/api-helpers';
import { adminStats } from '@/lib/agent/admin-service';
import { validationError } from '@/lib/agent/errors';
import { withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Activity totals, daily series and the in-process skip reasons (`bySkip` is not persisted). */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, (incoming) => {
    const raw = new URL(incoming.url).searchParams.get('days');
    const days = raw === null || raw === '' ? 7 : Number(raw);
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      throw validationError('days', 'days must be an integer from 1 to 30');
    }
    return ok(adminStats(days));
  });
}
