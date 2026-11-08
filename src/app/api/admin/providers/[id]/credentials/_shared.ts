import { fail, mapDomainError, parseJsonBody, type ParsedBody } from '@/lib/api-helpers';
import { requireProvider, type ActionContext } from '@/lib/provider-credentials';
import type { AuthContext } from '@/lib/types';

/** Route params of every handler under `/providers/:id/credentials`. */
export interface CredentialsRouteContext {
  params: Promise<{ id: string; credentialId?: string }>;
}

/**
 * The message `parseJsonBody` answers a zero-length body with: the only 400 this endpoint
 * has to forgive, because `inference` is optional and the console posts no body at all.
 */
const EMPTY_BODY_MESSAGE = 'request body is required';

/**
 * Parse a request body, treating a genuinely absent body as `{}`.
 *
 * The single-key test endpoint documents `inference` as optional and the console's Test
 * button posts no body, so an empty request must never be a 400.
 *
 * An absent body has two shapes and both must be caught: `body === null` for a Request
 * built without one (a unit test, the web adapter), and an *empty stream* under the node
 * adapter, which builds the handler's Request out of the request's `IncomingMessage` - so
 * `request.body` is never null there, and only the reader knows the body was empty. Hence
 * one rule for both: whatever the parser calls an empty body is optional; malformed JSON, a
 * non-object root and an oversized body keep their own 400 / 413.
 */
export async function parseOptionalBody(request: Request): Promise<ParsedBody> {
  const parsed = await parseJsonBody(request);
  if (!parsed.ok && parsed.status === 400 && parsed.message === EMPTY_BODY_MESSAGE) {
    return { ok: true, body: {} };
  }
  return parsed;
}

/**
 * Run a handler body, mapping the pool's domain errors (400 / 404 / 409) to the C4
 * envelope. Anything unexpected is rethrown for `withAdmin` to answer with a 500.
 */
export async function guardCredentials(
  work: () => Promise<Response> | Response,
): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    const mapped = mapDomainError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/** The timeline actor of an admin request: `admin:<userId>`. */
export function actionContext(auth: AuthContext): ActionContext {
  return { actor: `admin:${auth.user.id}` };
}

/** 404 unless the provider exists; credentials of another provider are never revealed. */
export function ensureProvider(providerId: string): Response | null {
  try {
    requireProvider(providerId);
    return null;
  } catch {
    return fail('provider not found', 404);
  }
}
