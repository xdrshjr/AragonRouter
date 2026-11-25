import { ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { parseSkillMarkdown } from '@/lib/agent/skills/frontmatter';
import { decodeUtf8, readCappedBytes, withSkillMember } from '@/lib/agent/skills/http';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A parsed draft is member-private input, not a resource anyone may cache. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface UploadBody {
  filename: string;
  content: string;
}

/**
 * The bytes are decoded strictly before `JSON.parse`: a rejecting decoder is the only way to
 * tell "not UTF-8" from "UTF-8 with odd characters", and a silently repaired body would be
 * stored as text the member never wrote.
 */
function readUpload(text: string): UploadBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw skillValidationError('body', 'the request body is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw skillValidationError('body', 'the request body must be a JSON object');
  }
  const body = parsed as Record<string, unknown>;
  if (typeof body.filename !== 'string' || body.filename.trim().length === 0) {
    throw skillValidationError('filename', 'filename must be a non-empty string');
  }
  if (typeof body.content !== 'string') {
    throw skillValidationError('content', 'content must be a string');
  }
  return { filename: body.filename.trim(), content: body.content };
}

/**
 * Parse an uploaded `SKILL.md` into a draft plus warnings. Nothing is stored: the member
 * reviews the draft in the editor and saves it through `POST /api/me/skills`.
 */
export async function POST(request: Request): Promise<Response> {
  return withSkillMember(request, async (incoming) => {
    const bytes = await readCappedBytes(incoming, SKILL_LIMITS.uploadBytesMax);
    const upload = readUpload(decodeUtf8(bytes));
    return ok(parseSkillMarkdown(upload.content, upload.filename), 200, NO_STORE);
  });
}
