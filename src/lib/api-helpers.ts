import {
  ApiKeyValidationError,
  findActiveApiKeyRecord,
  findActiveApiKeyRecordById,
  touchApiKey,
  type ApiKeyAuthRecord,
} from '@/lib/apikeys';
import { isSecureRequest } from '@/lib/auth';
import { mapBillingError } from '@/lib/billing/errors';
import { EncryptionError } from '@/lib/crypto';
import { ConfigurationError, getMaxRequestBodyBytes } from '@/lib/env';
import { insertRequestLog } from '@/lib/logs';
import { MediaError } from '@/lib/media/errors';
import { isPassCredential, verifyCapabilityPass } from '@/lib/media/pass';
import type { MediaCaller } from '@/lib/media/types';
import { assertModelAllowedFor, resolveKeyAccess } from '@/lib/model-catalog';
import {
  CredentialConflictError,
  CredentialNotFoundError,
  CredentialScopeChangedError,
  CredentialValidationError,
} from '@/lib/provider-credentials/validation';
import { ProviderValidationError } from '@/lib/providers';
import { authenticateRequest, readSessionCredential } from '@/lib/sessions';
import { RegistrationClosedError } from '@/lib/settings';
import { RELAY_PATHS } from '@/lib/upstream';
import {
  UserNotFoundError,
  UserRuleError,
  UserValidationError,
  getUserById,
} from '@/lib/users';
import type {
  AuthContext,
  ClientErrorBody,
  DataEnvelope,
  ErrorEnvelope,
  Protocol,
  UserPublic,
} from '@/lib/types';

const JSON_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

/** Raw JSON response with the shared headers. */
export function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
    return new Response(JSON.stringify(payload), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

/** C4 success envelope: `{ data: ... }`. */
export function ok<T>(data: T, status = 200, extraHeaders: Record<string, string> = {}): Response {
  const envelope: DataEnvelope<T> = { data };
  return jsonResponse(envelope, status, extraHeaders);
}

/** C4 failure envelope: `{ error: { message } }`. */
export function fail(message: string, status = 400): Response {
  const envelope: ErrorEnvelope = { error: { message } };
  return jsonResponse(envelope, status);
}

/** C3: every unauthenticated admin request answers exactly this body. */
export function unauthorized(): Response {
  return fail('unauthorized', 401);
}

/**
 * C-GUARD: authenticated but not allowed. Deliberately a different message from
 * `unauthorized` so the client can tell "sign in again" (401 => session-expired
 * signal, redirect to login) from "you may not do this" (403 => stay put).
 */
export function forbidden(): Response {
  return fail('forbidden', 403);
}

export function notFound(message = 'not found'): Response {
  return fail(message, 404);
}

export function serverError(message = 'internal server error'): Response {
  return fail(message, 500);
}

export function methodNotAllowed(allow: readonly string[]): Response {
  return jsonResponse({ error: { message: 'method not allowed' } }, 405, {
    allow: allow.join(', '),
  });
}

/** C2: client-facing (Anthropic compatible) error body. */
export function clientError(message: string, status = 400, type = 'api_error'): Response {
  const body: ClientErrorBody = { type: 'error', error: { type, message } };
  return jsonResponse(body, status);
}

/** C2: the exact 401 body clients expect for a missing/unknown key. */
export function clientAuthenticationError(message = 'invalid x-api-key'): Response {
  return clientError(message, 401, 'authentication_error');
}

/**
 * Legacy one-argument handler shape.
 *
 * Kept exported (it is part of the pre-C-GUARD surface the existing route handlers
 * and any consumer may name) but `withAdmin` no longer accepts it as a union with
 * {@link AuthHandler}: a function with fewer parameters is assignable to one with
 * more, so the old handlers keep compiling without a cast.
 */
export type AdminHandler = (request: Request) => Response | Promise<Response>;

/**
 * Handler that receives the resolved actor as well as the request (C-GUARD).
 *
 * Both guards take this one type: a handler that ignores the actor is still
 * assignable (TypeScript allows fewer parameters), while a handler that *declares*
 * a second parameter is checked against `AuthContext` instead of silently
 * receiving it through a cast.
 */
export type AuthHandler = (request: Request, context: AuthContext) => Response | Promise<Response>;

function describeAuthFailure(error: unknown): void {
  // Never echo the token or the cookie: only that a guard failed.
  const name = error instanceof Error ? error.name : 'unknown';
  console.error('[auth] session resolution failed', name);
}

function resolveActor(request: Request): AuthContext | null {
  try {
    return authenticateRequest(request);
  } catch (error) {
    describeAuthFailure(error);
    return null;
  }
}

/**
 * C-GUARD: admin guard for `/api/admin/**`, same export name and arity as before.
 *
 *  - no/expired/revoked session, or a disabled user -> `401 {error:{message:"unauthorized"}}`
 *  - a live session whose user is a `member`       -> `403 {error:{message:"forbidden"}}`
 *  - an active `admin`                             -> the handler runs
 *
 * The actor is passed as the handler's second argument; the existing one-argument
 * handlers simply ignore it.
 */
export async function withAdmin(
  request: Request,
  handler: AuthHandler,
): Promise<Response> {
  if (isUntrustedCookieWrite(request)) return unauthorized();
  const context = resolveActor(request);
  if (!context) return unauthorized();
  if (context.user.role !== 'admin' || context.user.status !== 'active') return forbidden();
  if (hasNonJsonCookieBody(request)) return nonJsonCookieBody();
  try {
    return await handler(request, context);
  } catch (error) {
    console.error('[admin] unhandled error', error);
    return serverError('internal server error');
  }
}

/**
 * C-GUARD: require any live session and hand the actor to the handler.
 *
 * Missing/expired/revoked/disabled => `401 {error:{message:'unauthorized'}}`.
 * A `member` is welcome here: role checks belong to `withAdmin`.
 */
export async function withAuth(request: Request, handler: AuthHandler): Promise<Response> {
  if (isUntrustedCookieWrite(request)) return unauthorized();
  const context = resolveActor(request);
  if (!context) return unauthorized();
  if (hasNonJsonCookieBody(request)) return nonJsonCookieBody();
  try {
    return await handler(request, context);
  } catch (error) {
    console.error('[auth] unhandled error', error);
    return serverError('internal server error');
  }
}

export type ParsedBody =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; message: string; status: number };

interface BoundedRead {
  ok: boolean;
  text: string;
  /** Set when the body exceeded the configured limit. */
  overflow: boolean;
  /** Set when the underlying stream failed mid-read. */
  failed: boolean;
}

/**
 * Read a request body with a hard byte budget.
 *
 * `Request.text()` would happily buffer gigabytes: any `ar-...` key holder (the
 * lowest-privilege party in the system) could exhaust the server's memory with a
 * single POST. The declared `content-length` is checked first so an honest client
 * is rejected without any read, and the stream is then read against the same
 * budget because that header is attacker-controlled.
 */
async function readBoundedRequestBody(request: Request, limitBytes: number): Promise<BoundedRead> {
  const declared = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > limitBytes) {
    return { ok: false, text: '', overflow: true, failed: false };
  }

  const body = request.body;
  if (!body) {
    // No stream (empty body, or a Request built from a string in tests/runtimes
    // without a stream). `text()` cannot grow past what `content-length` claimed.
    try {
      const text = await request.text();
      if (text.length > limitBytes) return { ok: false, text: '', overflow: true, failed: false };
      return { ok: true, text, overflow: false, failed: false };
    } catch {
      return { ok: false, text: '', overflow: false, failed: true };
    }
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limitBytes) {
        // Stop reading immediately: the rest of the body is never buffered.
        await reader.cancel().catch(() => undefined);
        return { ok: false, text: '', overflow: true, failed: false };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, text: '', overflow: false, failed: true };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged), overflow: false, failed: false };
}

/**
 * Parse a JSON object body defensively: bounded size, bad JSON, non-object roots.
 *
 * `status` is 413 for an oversized body and 400 for everything else, so callers can
 * answer with the right envelope without re-checking.
 */
export async function parseJsonBody(
  request: Request,
  limitBytes: number = getMaxRequestBodyBytes(),
): Promise<ParsedBody> {
  const read = await readBoundedRequestBody(request, limitBytes);
  if (read.overflow) {
    return {
      ok: false,
      message: `request body is too large: the limit is ${limitBytes} bytes`,
      status: 413,
    };
  }
  if (!read.ok) {
    return { ok: false, message: 'unable to read the request body', status: 400 };
  }
  const text = read.text;
  if (text.trim().length === 0) {
    return { ok: false, message: 'request body is required', status: 400 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: 'request body must be valid JSON', status: 400 };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'request body must be a JSON object', status: 400 };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

/**
 * Read the client credential from `x-api-key` or `Authorization: Bearer ar-...` (C2).
 * Only `ar-` prefixed values are accepted from the bearer header.
 */
export function extractClientApiKey(request: Request): string | null {
  const header = request.headers.get('x-api-key');
  if (header) {
    const trimmed = header.trim();
    if (trimmed.length > 0) return trimmed;
  }
  const authorization = request.headers.get('authorization');
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match || !match[1]) return null;
  return match[1].trim();
}

/** Session cookie helpers re-exported so routes do not import auth directly. */
export { isSecureRequest };

/** C4 list envelope. `nextCursor` is omitted unless the endpoint paginates. */
export function okList<T>(data: T[], nextCursor?: string | null): Response {
  const payload: { data: T[]; nextCursor?: string | null } = { data };
  if (nextCursor !== undefined) payload.nextCursor = nextCursor;
  return jsonResponse(payload);
}

/** C2 client credential as the relay consumes it: identity plus the C-ACCESS owner. */
export interface AuthorizedClientKey {
  id: string;
  name: string;
  /** C-ACCESS: `null` marks a system level key, which no tier restricts. */
  ownerUserId: string | null;
}

export type ClientAuthorization =
  | { ok: true; apiKey: AuthorizedClientKey }
  | { ok: false; response: Response };

/** A resolved credential plus the owner row that decides its account status. */
interface PresentedKey {
  record: ApiKeyAuthRecord;
  /** `null` for a system level key, or for an owner id that no account holds. */
  owner: UserPublic | null;
}

/**
 * Resolve the presented credential and its owner in one step.
 *
 * Returns the raw record (identity + owner) and the owner row so the caller can apply
 * the account-status gate without a second lookup. Lookup failures stay opaque: the
 * client learns that authentication could not be performed, never why.
 */
function resolvePresentedKey(
  presented: string,
): { ok: true; key: PresentedKey } | { ok: false; response: Response } {
  try {
    const record = findActiveApiKeyRecord(presented);
    if (!record) return { ok: false, response: clientAuthenticationError() };
    // A system level key has no owner to check. A key whose owner id points at no account is
    // refused by the caller (RT-1); C-ACCESS still fails it closed to the lowest tier as a
    // second line of defence.
    const owner = record.ownerUserId ? getUserById(record.ownerUserId) : null;
    return { ok: true, key: { record, owner } };
  } catch (error) {
    console.error('[relay] unable to verify the api key:', error);
    return {
      ok: false,
      response: clientError('internal error while verifying the api key', 500, 'api_error'),
    };
  }
}

/**
 * C2 client authentication: `x-api-key: ar-...` or `Authorization: Bearer ar-...`.
 * A missing or unknown/revoked key always yields
 * `401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`.
 *
 * ESC-1: the account status of the key's owner is decided *here*, in the
 * authentication layer. A key whose owner is no longer active, or no longer exists, is
 * refused with exactly the same 401 an unknown key gets, so the answer cannot be used to
 * probe which keys exist. Tier resolution (C-ACCESS) therefore never sees a disabled or
 * deleted owner (RT-1: a deleted account's keys used to authenticate as the lowest tier).
 *
 * On success the result carries `ownerUserId`, which `resolveKeyAccess` needs: without
 * it every key would read as system level and the tier check would silently vanish.
 */
export function authorizeClientRequest(request: Request): ClientAuthorization {
  const presented = extractClientApiKey(request);
  if (!presented) return { ok: false, response: clientAuthenticationError() };

  const resolved = resolvePresentedKey(presented);
  if (!resolved.ok) return resolved;
  const { record, owner } = resolved.key;
  const hasOwner = record.ownerUserId !== null;
  if (hasOwner && (owner === null || owner.status !== 'active')) {
    return { ok: false, response: clientAuthenticationError() };
  }

  touchApiKey(record.id);
  return {
    ok: true,
    apiKey: { id: record.id, name: record.name, ownerUserId: record.ownerUserId },
  };
}

/** C-ENFORCE: `error` value of the audit row written for a refused request. */
export const TIER_DENIED_LOG_ERROR = 'tier_denied';

/** Longest model name echoed back in a 403 message (mirrors `request_logs.model`). */
const MODEL_LABEL_MAX_LENGTH = 200;

/** C-ENFORCE verdict: either the relay may proceed, or this response is the answer. */
export type ModelAuthorization = { ok: true } | { ok: false; response: Response };

/**
 * The model name as it may appear in a client message: control characters stripped,
 * trimmed and bounded, so a hostile `body.model` cannot forge response framing or
 * bloat the error body. Mirrors the cleaning `isModelAllowedForTier` applies.
 */
function modelLabel(model: unknown): string {
  if (typeof model !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = model.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned.length <= MODEL_LABEL_MAX_LENGTH) return cleaned;
  return cleaned.slice(0, MODEL_LABEL_MAX_LENGTH);
}

/**
 * The protocol of the relay route that called us, read off the request path.
 *
 * The routes cannot pass it (C-ENFORCE fixes the signature at three arguments), and
 * deriving it from the path means the audit row carries the same `protocol`/`path`
 * pair the relay itself writes for that entry point.
 */
function relayProtocolForRequest(request: Request): Protocol {
  return new URL(request.url).pathname.endsWith('/chat/completions') ? 'openai' : 'anthropic';
}

/**
 * C-ENFORCE audit: one `status = 403`, `error = 'tier_denied'` row per refused request.
 *
 * Tokens stay `NULL` because nothing was relayed, so a denied request never pollutes
 * the usage totals. Best effort on purpose: the client has already been told "not
 * allowed", and a logging failure must not turn that clean 403 into a 500.
 */
function recordTierDenial(
  request: Request,
  apiKey: { id: string },
  model: unknown,
): void {
  const protocol = relayProtocolForRequest(request);
  try {
    insertRequestLog({
      protocol,
      path: RELAY_PATHS[protocol],
      model: modelLabel(model),
      upstream: null,
      status: 403,
      latencyMs: 0,
      inputTokens: null,
      outputTokens: null,
      apiKeyId: apiKey.id,
      error: TIER_DENIED_LOG_ERROR,
      stream: false,
    });
  } catch (error) {
    console.error('[relay] unable to persist the tier denial log:', error);
  }
}

/**
 * C-ENFORCE: may this credential relay to the model the parsed body names?
 *
 * Must be called *after* `parseJsonBody` and *before* `relay`, so a refused request
 * never reaches an upstream (no provider selection, no network call, no tokens spent).
 *
 * The decision comes from the shared C-ACCESS helpers, so the relay and the model
 * listing can never disagree:
 *  - system level keys and keys owned by an admin are unrestricted;
 *  - a request without a usable `model` string is not intercepted at all - whether the
 *    body is valid is the upstream's business, and this check must not invent a 400;
 *  - everything else is judged by the catalog grant matrix (which defaults to open).
 *
 * On refusal the response body is the C2 client error shape:
 * `{"type":"error","error":{"type":"permission_error","message":"model \"<id>\" is not
 * available for your tier"}}`.
 *
 * @param request the inbound request (only its path is read, for the audit row).
 * @param apiKey the credential resolved by {@link authorizeClientRequest}; an absent
 *   `ownerUserId` reads as a system level key.
 * @param body the object `parseJsonBody` returned.
 */
export function authorizeModelAccess(
  request: Request,
  apiKey: { id: string; ownerUserId?: string | null },
  body: Record<string, unknown>,
): ModelAuthorization {
  try {
    return decideModelAccess(request, apiKey, body);
  } catch (error) {
    // The gate reads the account and the grant table, i.e. uncontrollable IO. A failure
    // there must not escape as an unhandled exception (which the framework answers with
    // an unstructured 500) and must never fall through to the relay: answer the same C2
    // shape `authorizeClientRequest` uses for a lookup failure, and keep the reason opaque.
    console.error('[relay] unable to resolve model access:', error);
    return {
      ok: false,
      response: clientError('internal error while checking model access', 500, 'api_error'),
    };
  }
}

/** The gate itself; every outcome here is a deliberate answer, never an accident. */
function decideModelAccess(
  request: Request,
  apiKey: { id: string; ownerUserId?: string | null },
  body: Record<string, unknown>,
): ModelAuthorization {
  const access = resolveKeyAccess(apiKey);
  // A caller that is not handed `parseJsonBody`'s object (plain JS consumer) must not be
  // able to turn the gate into a `TypeError`: a body without a usable `model` is simply
  // passed through to the upstream, which owns body validation.
  const model = typeof body === 'object' && body !== null ? body.model : undefined;
  if (assertModelAllowedFor(access, model).ok) return { ok: true };

  recordTierDenial(request, apiKey, model);
  const message = `model ${JSON.stringify(modelLabel(model))} is not available for your tier`;
  return { ok: false, response: clientError(message, 403, 'permission_error') };
}

/**
 * Translate a known domain validation error into an admin error response (C4).
 * Returns `null` for anything unexpected so the caller can rethrow a 500.
 *
 * User errors: `UserValidationError` / `UserRuleError` (400 - the request cannot
 * be honoured as made), `UserNotFoundError` (404), `RegistrationClosedError` (403).
 */
export function mapDomainError(error: unknown): Response | null {
  if (error instanceof MediaError) return mediaErrorResponse(error);
  const billing = mapBillingError(error);
  if (billing) return billing;
  if (
    error instanceof ApiKeyValidationError ||
    error instanceof ProviderValidationError ||
    error instanceof CredentialValidationError
  ) {
    return fail(error.message, 400);
  }
  if (error instanceof CredentialNotFoundError) {
    return notFound(error.message);
  }
  if (error instanceof CredentialScopeChangedError) {
    const body = { error: { message: error.message, code: 'scope_changed', actual: error.actual } };
    return jsonResponse(body, 409);
  }
  if (error instanceof CredentialConflictError) {
    return fail(error.message, 409);
  }
  if (error instanceof UserValidationError || error instanceof UserRuleError) {
    return fail(error.message, 400);
  }
  if (error instanceof UserNotFoundError) {
    return notFound(error.message);
  }
  if (error instanceof RegistrationClosedError) {
    return forbidden();
  }
  if (error instanceof ConfigurationError || error instanceof EncryptionError) {
    // Configuration problems are server-side; the message is actionable but
    // never contains a secret value.
    return fail(error.message, 500);
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Media capability plane (spec 5.2): one caller-authentication entry point.
 * ------------------------------------------------------------------ */

export type { MediaCaller };

/**
 * The error envelope of the media plane: `{ error: { message, code } }`, a superset of C4.
 *
 * Every media failure carries a stable `code`, so a client never has to parse a message.
 * `retryAfterSeconds` becomes a `Retry-After` header, `extra` fields (`actual` for a
 * changed bulk scope) are merged into the error object.
 */
export function mediaFail(
  code: string,
  message: string,
  status: number,
  options: { retryAfterSeconds?: number; extra?: Readonly<Record<string, unknown>> } = {},
): Response {
  const headers: Record<string, string> = {};
  if (options.retryAfterSeconds !== undefined) {
    headers['retry-after'] = String(Math.max(1, Math.ceil(options.retryAfterSeconds)));
  }
  return jsonResponse({ error: { message, code, ...options.extra } }, status, headers);
}

/** Render a typed media error through the one status table (`MEDIA_ERROR_STATUS`). */
export function mediaErrorResponse(error: MediaError): Response {
  return mediaFail(error.code, error.message, error.status, {
    retryAfterSeconds: error.retryAfterSeconds,
    extra: error.extra,
  });
}

/** Either the resolved caller or the 401 that answers the request. */
export type MediaAuthorization =
  | { ok: true; caller: MediaCaller }
  | { ok: false; response: Response };

/**
 * The same body for every authentication failure: no key, unknown key, disabled owner, no
 * session and a refused cross-site request all look alike, so none of them is an oracle.
 */
function mediaUnauthorized(): MediaAuthorization {
  return {
    ok: false,
    response: mediaFail('authentication_error', 'invalid or missing credentials', 401),
  };
}

/** Methods that cannot change state: the cross-site guard leaves them alone. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/** `Sec-Fetch-Site` values a browser sends for a page of this very origin (or the user typing). */
const TRUSTED_FETCH_SITES: ReadonlySet<string> = new Set(['same-origin', 'none']);

/**
 * True for a state-changing request whose session token rode in on a cookie.
 *
 * A browser attaches the cookie to whatever a page asks it to send, so only this kind of
 * request can be forged from another site. A session token presented in `Authorization: Bearer`
 * cannot be attached by a cross-site page without a pre-flight, which this server never
 * grants; scripts that use it (the PowerShell tooling) are therefore not guarded.
 */
function isCookieCarriedWrite(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;
  return readSessionCredential(request)?.via === 'cookie';
}

/**
 * True when a cookie-carried write was not issued by this origin's own pages.
 *
 * `SameSite=Lax` and `Sec-Fetch-Site: same-site` share one notion of "site" (the registrable
 * domain), so a page on a sibling sub-domain is `same-site`, carries the Lax cookie and would
 * pass a guard that only refuses `cross-site`. Only `same-origin` and `none` are trusted; the
 * console is served from the API's own origin, so that costs no legitimate caller anything.
 * A client that sends no header at all (curl, a server) is not a browser being tricked into
 * acting, so a missing header passes (RV-25, RW-1).
 *
 * Applied by the wrappers every console route goes through, not by individual routes (L-20).
 */
export function isUntrustedCookieWrite(request: Request): boolean {
  if (!isCookieCarriedWrite(request)) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site === null) return false;
  return !TRUSTED_FETCH_SITES.has(site.trim().toLowerCase());
}

/**
 * Whether the request carries a body, judged from its headers alone.
 *
 * A client that sends a body announces it: `Content-Length`, or `Transfer-Encoding` when
 * chunked. A browser `DELETE` without a body sends neither. The body stream is no evidence:
 * Next hands *every* non-`GET` handler a stream, empty or not, so reading it here would
 * refuse every body-less cookie `DELETE` the console makes.
 */
function hasRequestBody(request: Request): boolean {
  const length = request.headers.get('content-length');
  if (length !== null) return Number(length) > 0;
  return request.headers.has('transfer-encoding');
}

/**
 * True when a cookie-carried write has a body that is not declared as JSON.
 *
 * A cross-origin `text/plain` or form `POST` is a CORS "simple request": the browser sends
 * it without a pre-flight, and `parseJsonBody` would accept the text. Demanding
 * `application/json` turns it into a request the browser must pre-flight, and this server
 * never answers one affirmatively. Covers browsers that send no `Sec-Fetch-Site` (RW-1), but
 * only for requests that carry a body: a body-less `POST` (an empty form) has no type to
 * demand, so on such a browser it relies on `Sec-Fetch-Site` alone (registered as D-44).
 */
function hasNonJsonCookieBody(request: Request): boolean {
  if (!isCookieCarriedWrite(request)) return false;
  if (!hasRequestBody(request)) return false;
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0] ?? '';
  return mediaType.trim().toLowerCase() !== 'application/json';
}

/** The answer of `withAdmin` / `withAuth` to {@link hasNonJsonCookieBody}, sent after auth. */
function nonJsonCookieBody(): Response {
  return fail('a request body sent with a session cookie must be application/json', 400);
}

function callerFromKey(apiKey: AuthorizedClientKey): MediaCaller {
  const access = resolveKeyAccess(apiKey);
  // `isAdmin` comes from the owner's role and from nothing else. "Not tier limited" is also
  // true for a system-level key, which is *not* an administrator (lesson L-1).
  const owner = apiKey.ownerUserId ? getUserById(apiKey.ownerUserId) : null;
  const userId = apiKey.ownerUserId ?? null;
  return {
    via: 'key',
    userId,
    apiKeyId: apiKey.id,
    tier: access.restricted ? access.tier : null,
    isAdmin: owner?.role === 'admin',
    isUnscoped: !access.restricted,
    key: userId ? `user:${userId}` : `key:${apiKey.id}`,
  };
}

function callerFromSession(user: UserPublic): MediaCaller {
  const isAdmin = user.role === 'admin';
  return {
    via: 'session',
    userId: user.id,
    apiKeyId: null,
    tier: isAdmin ? null : user.tier,
    isAdmin,
    isUnscoped: isAdmin,
    key: `user:${user.id}`,
  };
}

/** Per-route switches of {@link authorizeMediaCaller}; every one defaults to "refuse". */
export interface MediaAuthOptions {
  /** Accept a capability pass (`arp1.`). Routes opt in one by one; the default refuses. */
  allowPass?: boolean;
}

/**
 * A capability pass (spec CA 5.9): the signature and expiry are checked by `verifyCapabilityPass`;
 * the key must still exist and be active, and so must its owner, by the same rules a key gets
 * in {@link authorizeClientRequest}. A system-level key never has a pass (the agent layer does
 * not work for it). Every failure is the one 401 any bad credential gets.
 */
function authorizePass(raw: string): MediaAuthorization {
  const claims = verifyCapabilityPass(raw, Date.now());
  if (!claims) return mediaUnauthorized();
  try {
    const record = findActiveApiKeyRecordById(claims.keyId);
    if (!record || record.ownerUserId === null) return mediaUnauthorized();
    const owner = getUserById(record.ownerUserId);
    if (!owner || owner.status !== 'active') return mediaUnauthorized();
    const base = callerFromKey({ id: record.id, name: record.name, ownerUserId: record.ownerUserId });
    touchApiKey(record.id);
    return { ok: true, caller: { ...base, via: 'pass', passCaps: claims.caps } };
  } catch (error) {
    console.error('[media] unable to verify the capability pass:', error);
    return { ok: false, response: mediaFail('internal_error', 'internal error while verifying the api key', 500) };
  }
}

/**
 * Authenticate a media-plane request: an `ar-` key, or the console session cookie.
 *
 * A cookie path exists because `<img>`, `<video>` and `<audio>` cannot attach headers, so
 * asset bytes must be readable with the session alone (lesson L-8). When both are presented
 * the key wins, and an invalid key is a 401 even if a valid cookie rides along.
 */
export function authorizeMediaCaller(
  request: Request,
  options: MediaAuthOptions = {},
): MediaAuthorization {
  const presented = extractClientApiKey(request);
  if (presented && isPassCredential(presented)) {
    return options.allowPass === true ? authorizePass(presented) : mediaUnauthorized();
  }
  if (presented) {
    const keyed = authorizeClientRequest(request);
    if (keyed.ok) return { ok: true, caller: callerFromKey(keyed.apiKey) };
    // A failure to look the key up is the server's, not the key's: a 401 would tell a client
    // holding a good key to throw it away.
    if (keyed.response.status >= 500) {
      const message = 'internal error while verifying the api key';
      return { ok: false, response: mediaFail('internal_error', message, 500) };
    }
    return mediaUnauthorized();
  }
  if (isUntrustedCookieWrite(request)) return mediaUnauthorized();
  const context = resolveActor(request);
  if (!context) return mediaUnauthorized();
  // The session carries only identity and role; the tier lives on the account row.
  const account = getUserById(context.user.id);
  if (!account || account.status !== 'active') return mediaUnauthorized();
  // After authentication on purpose: a guest must not learn this rule from a different answer.
  if (hasNonJsonCookieBody(request)) {
    return {
      ok: false,
      response: mediaFail(
        'invalid_request',
        'a request body sent with a session cookie must be application/json',
        400,
      ),
    };
  }
  return { ok: true, caller: callerFromSession(account) };
}
