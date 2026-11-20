import { ok } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { validationError } from '@/lib/agent/errors';
import { assertNotDisabled, readBody, withAgentMember } from '@/lib/agent/http';
import { importMemories } from '@/lib/agent/memory/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `{ format: json | markdown, content }`: at most 200 items / 1 MiB; bad rows are skipped. */
export async function POST(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    assertNotDisabled(auth.user.id);
    const body = await readBody(incoming);
    if (body.format !== 'json' && body.format !== 'markdown') {
      throw validationError('format', 'format must be json or markdown');
    }
    if (typeof body.content !== 'string') throw validationError('content', 'content must be a string');
    const result = importMemories(
      auth.user.id,
      { format: body.format, content: body.content },
      { perUserCap: loadAgentConfig().memory.perUserCap },
    );
    return ok(result);
  });
}
