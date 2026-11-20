import { ok } from '@/lib/api-helpers';
import { AgentError, validationError } from '@/lib/agent/errors';
import { readCappedText, withAgentAdmin } from '@/lib/agent/http';
import { importGuidancePack } from '@/lib/agent/guidance/transfer';
import { AGENT_LIMITS } from '@/lib/agent/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readPack(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  const tooLarge = (): AgentError =>
    new AgentError('AGENT_PAYLOAD_TOO_LARGE', 'the guidance pack is larger than 512 KiB', {
      limitBytes: AGENT_LIMITS.guidanceImportMaxBytes,
    });
  if (declared > AGENT_LIMITS.guidanceImportMaxBytes) throw tooLarge();
  const text = await readCappedText(request, AGENT_LIMITS.guidanceImportMaxBytes, tooLarge);
  try {
    return JSON.parse(text);
  } catch {
    throw validationError('body', 'the request body is not valid JSON');
  }
}

/** Every entry of the pack becomes a draft (disabled); bad entries are reported by index. */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    return ok(importGuidancePack(auth.user.id, await readPack(incoming)));
  });
}
