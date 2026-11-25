/**
 * The skill surface's boundary (spec SK §7.1, P1-1): two guards and a bounded byte reader.
 *
 * `withAuth` / `withAdmin` turn every exception into a 500 and `AgentErrorCode` is a closed
 * union, so `SKILL_*` codes need their own mapper. These guards catch `SkillError` only:
 * anything else is a real programming error and must stay a 500.
 */
import { jsonResponse, parseJsonBody, withAdmin, withAuth, type AuthHandler } from '@/lib/api-helpers';
import { getMaxRequestBodyBytes } from '@/lib/env';
import { SkillError, skillTooLargeError, skillValidationError } from '@/lib/agent/skills/errors';
import {
  SKILL_FEEDBACK_KINDS,
  isSkillFeedbackKind,
  type SkillFeedbackKind,
} from '@/lib/agent/skills/types';

/** `{ error: { message, code, details? } }`, the shape every other plane answers with. */
export function skillFail(
  code: string,
  message: string,
  status: number,
  details?: Readonly<Record<string, unknown>>,
): Response {
  return jsonResponse({ error: { message, code, ...(details ? { details } : {}) } }, status);
}

export function skillErrorResponse(error: SkillError): Response {
  return skillFail(error.code, error.message, error.status, error.details);
}

async function runMapped(handler: AuthHandler, request: Request, auth: Parameters<AuthHandler>[1]): Promise<Response> {
  try {
    return await handler(request, auth);
  } catch (error) {
    if (error instanceof SkillError) return skillErrorResponse(error);
    throw error;
  }
}

/** Member guard: any live session; a `SkillError` becomes its stable envelope. */
export function withSkillMember(request: Request, handler: AuthHandler): Promise<Response> {
  return withAuth(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/** Administrator guard with the same mapping. */
export function withSkillAdmin(request: Request, handler: AuthHandler): Promise<Response> {
  return withAdmin(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/**
 * Read a request body with a running byte cap and return the raw bytes.
 *
 * Returns `Buffer` on purpose: `readCappedText` decodes with `toString('utf8')` first, which
 * replaces invalid bytes with U+FFFD, so a later `TextDecoder({fatal:true})` could never fail
 * and "not valid UTF-8" would have no observable test (spec SK P1-6).
 */
export async function readCappedBytes(
  request: Request,
  maxBytes: number,
  tooLarge: () => SkillError = () => skillTooLargeError(`the body is limited to ${maxBytes} bytes`),
): Promise<Buffer> {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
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
  return Buffer.concat(chunks);
}

/** Strict UTF-8 decode of an already-capped body; a bad byte is a 400, never a silent repair. */
export function decodeUtf8(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SkillError('SKILL_VALIDATION', 'the uploaded file is not valid UTF-8', { field: 'content' });
  }
}

/**
 * A required boolean field of a state body.
 *
 * Shared by the member and the administrator state routes: two copies of this one-liner would
 * drift, and the `{ enabled }` / `{ pinned }` verbs must answer identically on both surfaces
 * (spec R2 §4.1-7).
 */
export function readSkillBool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw skillValidationError(field, `${field} must be a boolean`);
  return value;
}

/**
 * A verdict of the four the skill surface accepts (spec E §4.2.4).
 *
 * One reader for all three feedback routes: three copies of the whitelist is exactly how the
 * three surfaces would drift into three vocabularies.
 */
export function readSkillVerdict(value: unknown): SkillFeedbackKind {
  if (isSkillFeedbackKind(value)) return value;
  throw skillValidationError('verdict', `verdict must be one of ${SKILL_FEEDBACK_KINDS.join(', ')}`);
}

/** The optional `note` of a verdict: absent, or text of at most 200 characters. */
export function readSkillNote(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw skillValidationError('note', 'note must be text');
  return value.trim().slice(0, 200);
}

/** The JSON object body of a write; 400 `SKILL_VALIDATION` on anything else. */
export async function readSkillBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseJsonBody(request, getMaxRequestBodyBytes());
  if (parsed.ok) return parsed.body;
  if (parsed.status === 413) {
    throw skillTooLargeError(`the request body is limited to ${getMaxRequestBodyBytes()} bytes`);
  }
  throw new SkillError('SKILL_VALIDATION', parsed.message, { field: 'body' });
}

/**
 * Like {@link readSkillBody} but an empty body is `{}` (DELETE with an optional `{confirm}`).
 *
 * The body is first drained through {@link readCappedBytes} so that "is it empty?" costs no
 * more than the same bound every other reader pays; replaying those bytes into
 * {@link readSkillBody} keeps one JSON validator instead of a second copy of its messages.
 * (Reading `request.clone().text()` to look for emptiness would buffer an unbounded body.)
 */
export async function readOptionalSkillBody(request: Request): Promise<Record<string, unknown>> {
  const bytes = await readCappedBytes(request, getMaxRequestBodyBytes());
  if (bytes.byteLength === 0) return {};
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  // `Uint8Array`, not `Buffer`: only a plain byte array is a `BodyInit` in the platform types.
  return readSkillBody(
    new Request(request.url, { method: request.method, headers, body: new Uint8Array(bytes) }),
  );
}
