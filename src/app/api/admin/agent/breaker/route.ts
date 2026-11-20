import { ok } from '@/lib/api-helpers';
import { breakerView } from '@/lib/agent/admin-service';
import { writeAudit } from '@/lib/agent/audit';
import { validationError } from '@/lib/agent/errors';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { readBody, withAgentAdmin } from '@/lib/agent/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Current breaker state of the fast model. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => ok(breakerView()));
}

/** `{ "action": "reset" }`: close the breaker immediately (audited). */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    if (body.action !== 'reset') throw validationError('action', 'action must be "reset"');
    fastBreaker().reset();
    writeAudit(auth.user.id, 'breaker_reset', null, '');
    return ok(breakerView());
  });
}
