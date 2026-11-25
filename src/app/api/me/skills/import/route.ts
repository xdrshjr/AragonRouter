import { ok } from '@/lib/api-helpers';
import { SkillError, skillTooLargeError, skillValidationError } from '@/lib/agent/skills/errors';
import { decodeUtf8, readCappedBytes, withSkillMember } from '@/lib/agent/skills/http';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { importSkillPack } from '@/lib/agent/skills/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The created drafts are member-private: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/** A bundle is read as raw bytes: a huge one must be refused before it is buffered. */
function tooLarge(): SkillError {
  return skillTooLargeError(`a skill pack is limited to ${SKILL_LIMITS.importPackBytesMax} bytes`);
}

async function readPack(request: Request): Promise<unknown> {
  const bytes = await readCappedBytes(request, SKILL_LIMITS.importPackBytesMax, tooLarge);
  const text = decodeUtf8(bytes);
  try {
    return JSON.parse(text);
  } catch {
    throw skillValidationError('body', 'the request body is not valid JSON');
  }
}

/**
 * Import a portable pack. Every entry lands as a `draft` (an import never publishes), and one
 * bad entry is reported in `skipped` instead of aborting the batch.
 */
export async function POST(request: Request): Promise<Response> {
  return withSkillMember(request, async (incoming, auth) => {
    const pack = await readPack(incoming);
    return ok(importSkillPack(auth.user.id, auth.user.id, pack), 201, NO_STORE);
  });
}
