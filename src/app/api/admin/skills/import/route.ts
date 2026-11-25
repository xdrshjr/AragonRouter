import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { decodeUtf8, readCappedBytes, withSkillAdmin } from '@/lib/agent/skills/http';
import { importSkillPack, SKILL_PACK_FORMAT } from '@/lib/agent/skills/transfer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The ceiling the spec puts on a bundle; it is read with a running cap, not after the fact. */
const PACK_BYTES_MAX = 512 * 1024;

function parsePackObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SkillError('SKILL_VALIDATION', 'the skill pack must be valid JSON', { field: 'body' });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SkillError('SKILL_VALIDATION', 'the skill pack must be a JSON object', { field: 'body' });
  }
  return parsed as Record<string, unknown>;
}

/** A bundle of another format is refused here rather than half-imported as "skipped: invalid". */
async function readPack(request: Request): Promise<Record<string, unknown>> {
  const bytes = await readCappedBytes(
    request,
    PACK_BYTES_MAX,
    () => new SkillError('SKILL_PAYLOAD_TOO_LARGE', `a skill pack is limited to ${PACK_BYTES_MAX} bytes`),
  );
  const pack = parsePackObject(decodeUtf8(bytes));
  if (pack.format !== SKILL_PACK_FORMAT) {
    throw new SkillError('SKILL_VALIDATION', `format must be "${SKILL_PACK_FORMAT}"`, { field: 'format' });
  }
  return pack;
}

/** Import a bundle into the platform library; every entry lands as a `draft`. */
export async function POST(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming, auth) => {
    const pack = await readPack(incoming);
    return ok(importSkillPack(null, auth.user.id, pack), 201);
  });
}
