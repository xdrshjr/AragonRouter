import { ok } from '@/lib/api-helpers';
import { assertNotDisabled, readBody, withAgentMember } from '@/lib/agent/http';
import { previewInjection, readPreviewRequest } from '@/lib/agent/member-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the next message would be given, produced by the same code as a live request. Writes
 * nothing, queues nothing and never calls a model.
 */
export async function POST(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    assertNotDisabled(auth.user.id);
    return ok(previewInjection(auth.user.id, readPreviewRequest(await readBody(incoming)), incoming));
  });
}
