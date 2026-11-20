import {
  jsonResponse,
  parseJsonBody,
  withAdmin,
  withAuth,
  type AuthHandler,
} from '@/lib/api-helpers';
import { AgentError } from '@/lib/agent/errors';
import { getPrefs } from '@/lib/agent/prefs';
import type { AuthContext } from '@/lib/types';

/** `{ error: { message, code, details? } }`, the same shape the media plane answers with. */
export function agentFail(
  code: string,
  message: string,
  status: number,
  details?: Readonly<Record<string, unknown>>,
): Response {
  return jsonResponse({ error: { message, code, ...(details ? { details } : {}) } }, status);
}

export function agentErrorResponse(error: AgentError): Response {
  return agentFail(error.code, error.message, error.status, error.details);
}

async function runMapped(handler: AuthHandler, request: Request, auth: AuthContext): Promise<Response> {
  try {
    return await handler(request, auth);
  } catch (error) {
    if (error instanceof AgentError) return agentErrorResponse(error);
    throw error;
  }
}

/** Member guard: any live session; an `AgentError` thrown inside becomes its stable envelope. */
export function withAgentMember(request: Request, handler: AuthHandler): Promise<Response> {
  return withAuth(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/** Administrator guard with the same error mapping. */
export function withAgentAdmin(request: Request, handler: AuthHandler): Promise<Response> {
  return withAdmin(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/**
 * Read a request body as text with a running byte cap, so a chunked upload without a declared
 * length cannot be buffered unbounded; stops reading as soon as the cap is crossed.
 */
export async function readCappedText(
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

/** The JSON object body of a write; 400 `AGENT_VALIDATION` on anything else. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseJsonBody(request);
  if (parsed.ok) return parsed.body;
  throw new AgentError('AGENT_VALIDATION', parsed.message, { path: 'body' });
}

/** Like {@link readBody} but an empty body is `{}` (DELETE with an optional `{confirm}`). */
export async function readOptionalBody(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get('content-length');
  if (length === '0' || (length === null && request.body === null)) return {};
  const text = await request.clone().text();
  if (text.trim().length === 0) return {};
  return readBody(request);
}

/** Destructive operations must carry `{ "confirm": true }`. */
export function requireConfirm(body: Record<string, unknown>): void {
  if (body.confirm !== true) {
    throw new AgentError('AGENT_CONFIRM_REQUIRED', 'this action needs {"confirm": true}');
  }
}

/** `403 AGENT_DISABLED` for a user an administrator switched off; only for content-adding calls. */
export function assertNotDisabled(userId: string): void {
  if (getPrefs(userId).disabledByAdmin) {
    throw new AgentError('AGENT_DISABLED', 'your Agent augmentations are paused by an administrator');
  }
}

export interface PageQuery {
  limit: number | undefined;
  cursor: string | null;
}

export function readPage(params: URLSearchParams): PageQuery {
  const raw = params.get('limit');
  let limit: number | undefined;
  if (raw !== null && raw !== '') {
    limit = Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new AgentError('AGENT_VALIDATION', 'limit must be an integer between 1 and 100', { path: 'limit' });
    }
  }
  return { limit, cursor: params.get('cursor') };
}

export function readChoice<T extends string>(
  params: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return undefined;
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  throw new AgentError('AGENT_VALIDATION', `${name} must be one of ${allowed.join(', ')}`, { path: name });
}

/** Headers of a file download from the private surface: never cacheable. */
export function downloadHeaders(filename: string, contentType: string): Record<string, string> {
  return {
    'content-type': contentType,
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'no-store',
  };
}

export function downloadResponse(body: string, filename: string, contentType: string): Response {
  return new Response(body, { status: 200, headers: downloadHeaders(filename, contentType) });
}
