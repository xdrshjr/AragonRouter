import { ok } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { AgentError, validationError } from '@/lib/agent/errors';
import { assertNotDisabled, withAgentMember } from '@/lib/agent/http';
import { importGenePack } from '@/lib/agent/gene/transfer';
import { AGENT_LIMITS } from '@/lib/agent/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read the body with a running byte cap, so a chunked upload cannot be buffered unbounded. */
async function readCapped(
  request: Request,
  maxBytes: number,
  tooLarge: () => AgentError,
): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readPack(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  const tooLarge = (): AgentError =>
    new AgentError('AGENT_PAYLOAD_TOO_LARGE', 'the gene pack is larger than 512 KiB', {
      limitBytes: AGENT_LIMITS.geneImportMaxBytes,
    });
  if (declared > AGENT_LIMITS.geneImportMaxBytes) throw tooLarge();
  const text = await readCapped(request, AGENT_LIMITS.geneImportMaxBytes, tooLarge);
  try {
    return JSON.parse(text);
  } catch {
    throw validationError('body', 'the request body is not valid JSON');
  }
}

/** A gene pack: every gene lands in the inbox as a candidate; bad entries are reported by index. */
export async function POST(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    assertNotDisabled(auth.user.id);
    const pack = await readPack(incoming);
    const result = importGenePack(auth.user.id, pack, {
      genePerUserCap: loadAgentConfig().gene.perUserCap,
    });
    return ok(result);
  });
}
