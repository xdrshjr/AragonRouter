/**
 * The graph surface's boundary (spec GW §6.4, R-GW-8).
 *
 * This is a **thin** adapter and nothing else. `src/lib/agent/http.ts` already maps an
 * `AgentError` back to its own status and `{error:{message,code}}` envelope, and every skill
 * route relies on that; copying `runMapped` here would create a second source of truth that
 * drifts. What is genuinely missing is only:
 *   ① `AgentErrorCode` is a closed set, so the twelve `GRAPH_*` codes need their own table;
 *   ② the domain throws `GraphError`, which must become an `AgentError` before the guards see it.
 *
 * Anything that is not a `GraphError` is a real programming error and must stay a 500.
 */
import { parseJsonBody, withAdmin, withAuth, type AuthHandler } from '@/lib/api-helpers';
import { getMaxRequestBodyBytes } from '@/lib/env';
import { AgentError } from '@/lib/agent/errors';
import { GraphError, graphTooLarge } from '@/lib/agent/graph/errors';
import { readCappedText } from '@/lib/agent/http';

/** Map one domain code onto an `AgentErrorCode` the shared guards already understand. */
const AGENT_CODE_FOR: Readonly<Record<string, ConstructorParameters<typeof AgentError>[0]>> = {
  GRAPH_VALIDATION: 'AGENT_VALIDATION',
  GRAPH_CYCLE: 'AGENT_VALIDATION',
  GRAPH_UNREACHABLE_NODE: 'AGENT_VALIDATION',
  GRAPH_LIMIT_REACHED: 'AGENT_LIMIT_REACHED',
  GRAPH_NOT_FOUND: 'AGENT_NOT_FOUND',
  GRAPH_CONFLICT: 'AGENT_CONFLICT',
  GRAPH_RUN_NOT_FOUND: 'AGENT_NOT_FOUND',
  GRAPH_RUN_FINISHED: 'AGENT_CONFLICT',
  GRAPH_DISABLED: 'AGENT_DISABLED',
  GRAPH_PAYLOAD_TOO_LARGE: 'AGENT_PAYLOAD_TOO_LARGE',
  GRAPH_PLAN_UNAVAILABLE: 'AGENT_FAST_UNAVAILABLE',
  GRAPH_PLAN_FAILED: 'AGENT_FAST_FAILED',
};

/**
 * `GraphError` → `AgentError`, carrying the **graph** code and status across.
 *
 * The domain code is what the console and the API docs talk about, so it is what the response
 * prints; only the HTTP status comes from the agent table. `details.graphCode` keeps both
 * readable, which is what makes a log line unambiguous.
 */
export function toAgentError(error: GraphError): AgentError {
  const code = AGENT_CODE_FOR[error.code] ?? 'AGENT_VALIDATION';
  const wrapped = new AgentError(code, error.message, {
    ...(error.details ?? {}),
    graphCode: error.code,
  });
  // The graph code owns the status when the two disagree (they do for the two 5xx codes).
  return Object.assign(wrapped, { status: error.status });
}

async function runMapped(handler: AuthHandler, request: Request, auth: Parameters<AuthHandler>[1]): Promise<Response> {
  try {
    return await handler(request, auth);
  } catch (error) {
    if (error instanceof GraphError) throw toAgentError(error);
    throw error;
  }
}

/** Member guard: any live session; a `GraphError` becomes its stable envelope. */
export function withGraphMember(request: Request, handler: AuthHandler): Promise<Response> {
  return withAuth(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/** Administrator guard with the same mapping. */
export function withGraphAdmin(request: Request, handler: AuthHandler): Promise<Response> {
  return withAdmin(request, (incoming, auth) => runMapped(handler, incoming, auth));
}

/**
 * The JSON object body of a write, read through the shared capped reader.
 *
 * `readCappedText` is reused rather than reimplemented (spec GW §6.4): it already streams with
 * a running byte cap, so a chunked upload with no declared length cannot be buffered unbounded.
 */
export async function readCappedJson(request: Request, maxBytes = getMaxRequestBodyBytes()): Promise<Record<string, unknown>> {
  const text = await readCappedText(request, maxBytes, () =>
    toAgentError(graphTooLarge(`the request body is limited to ${maxBytes} bytes`)),
  );
  if (text.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new GraphError('GRAPH_VALIDATION', 'the request body is not valid JSON', { path: 'body' });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new GraphError('GRAPH_VALIDATION', 'the request body must be one JSON object', { path: 'body' });
  }
  return parsed as Record<string, unknown>;
}

/** The JSON body of a write, answering 400 `GRAPH_VALIDATION` on anything that is not an object. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseJsonBody(request, getMaxRequestBodyBytes());
  if (parsed.ok) return parsed.body;
  if (parsed.status === 413) throw graphTooLarge(`the request body is limited to ${getMaxRequestBodyBytes()} bytes`);
  throw new GraphError('GRAPH_VALIDATION', parsed.message, { path: 'body' });
}

/** Like {@link readBody} but an empty body is `{}` (a DELETE with an optional `{confirm}`). */
export async function readOptionalBody(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get('content-length');
  if (length === '0' || (length === null && request.body === null)) return {};
  const text = await request.clone().text();
  if (text.trim().length === 0) return {};
  return readBody(request);
}

/** A required boolean field of a state body. */
export function readBool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new GraphError('GRAPH_VALIDATION', `${field} must be a boolean`, { path: field });
  }
  return value;
}

/** A required non-negative integer query/body field. */
export function readInt(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new GraphError('GRAPH_VALIDATION', `${field} must be an integer between ${min} and ${max}`, {
      path: field,
    });
  }
  return parsed;
}
