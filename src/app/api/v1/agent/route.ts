import { authorizeClientRequest, ok } from '@/lib/api-helpers';
import { clientStatus } from '@/lib/agent/member-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Self-check for a client developer: what the Agent layer would do for this key. Authenticated
 * with the `ar-` key like every `/v1` route; a system level key has no subject and reports
 * `subject: false` with every model off.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  return ok(clientStatus(auth.apiKey.ownerUserId));
}
