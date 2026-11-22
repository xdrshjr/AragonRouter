import { parseNextCursor } from '@/components/console/log-query';
import { notifySessionExpired } from '@/components/console/session-expiry';

/**
 * Console transport: the one place a console request is built, sent and unwrapped.
 *
 * Every console request goes through here, so no page repeats: `credentials:
 * 'same-origin'` (the `aragon_session` cookie), `cache: 'no-store'` (live data),
 * `{error:{message}}` (C4) turned into a typed `ApiError`, and a `/api/admin/**` or
 * `/api/me/**` 401 treated as an expired session (raised as the `session-expiry` signal
 * the shell answers with the guest view) while a `/api/auth/**` 401 stays an inline
 * credential failure.
 *
 * The scope files (`./admin`, `./auth`, `./me`, `./routes`) only declare endpoints; the
 * prefix, the 401 policy and the envelope handling live here, once. `./index` re-exports
 * everything, so `@/components/console/api` remains the single import site.
 */

/** Base path of the admin contract. */
export const ADMIN_API_BASE = '/api/admin';

/** Base path of the guest-reachable account contract (C-AUTH-WIRE). */
export const AUTH_API_BASE = '/api/auth';

/**
 * Base path of the self-service contract: its own prefix, not `/api/admin/me`, because a
 * member may call it. It shares the administrator transport - see `RequestScope`.
 */
export const ME_API_BASE = '/api/me';

/**
 * The client surface of the media capability plane (`/api/v1/capabilities`, `/api/v1/media/**`).
 * The Studio calls it with the session cookie, exactly like the other scopes; a 401 here means
 * the session is gone.
 */
export const CAPABILITY_API_BASE = '/api/v1';

/**
 * Base path of the public billing surface (`GET /api/billing/plans`). It needs no session, so
 * the plan catalog can render for any visitor; the member and administrator billing calls use
 * the `/api/me` and `/api/admin` scopes.
 */
export const BILLING_API_BASE = '/api/billing';

/** Cookie name from C3 (the browser owns it; used only for documentation/UI copy). */
export const SESSION_COOKIE_NAME = 'aragon_session';

/** Human-readable text shown when the session is gone. */
export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Sign in again.';

/**
 * What the console shows a signed-in `member` who reached an admin-only surface.
 *
 * The transport keeps the server's own word for a 403 (`forbidden`) because the gateway
 * contract tests pin it; translating it into operator copy is this layer's job, and every
 * screen that can show a 403 goes through {@link describeApiFailure} or renders this itself.
 */
export const ADMIN_REQUIRED_MESSAGE =
  'Administrator access required. Ask an administrator to grant your account the admin role.';

export type ApiErrorKind = 'network' | 'http' | 'protocol';

/** Every failure surfaced by this module is an `ApiError`. */
export class ApiError extends Error {
  /** HTTP status, or 0 when the request never completed. */
  readonly status: number;
  readonly kind: ApiErrorKind;
  /** Machine-readable `error.code` of the envelope (e.g. `scope_changed`), when sent. */
  readonly code: string | null;
  /** `error.actual` of a `scope_changed` answer: how many keys match now. */
  readonly actual: number | null;
  /** `error.details` of an Agent-layer answer (e.g. `{reason}` of a failed fast-model test). */
  readonly details: Record<string, unknown> | null;

  constructor(
    message: string,
    status = 0,
    kind: ApiErrorKind = 'http',
    extra: {
      code?: string | null;
      actual?: number | null;
      details?: Record<string, unknown> | null;
    } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kind = kind;
    this.code = extra.code ?? null;
    this.actual = extra.actual ?? null;
    this.details = extra.details ?? null;
  }
}

/** True when the failure is an authentication failure (C3 401). */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** True when the caller is signed in but not allowed (C-GUARD 403). */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}

/**
 * Operator-facing text for a failed request.
 *
 * A 403 is the only status whose server wording (`forbidden`) is an API token rather than
 * human copy, so it is translated here; everything else keeps the transport's message.
 */
export function describeApiFailure(error: unknown): string {
  if (isForbidden(error)) return ADMIN_REQUIRED_MESSAGE;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return 'The request failed.';
}

/** True when the user aborted the request (component unmounted, filter changed). */
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/** Every message rendered in the UI is capped, whatever the server sends. */
const MAX_MESSAGE_LENGTH = 400;

function truncateMessage(message: string): string {
  const collapsed = message.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_MESSAGE_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
}

/**
 * Extract a readable message from a C4 failure envelope. Tolerates shape drift
 * (`{error: 'text'}`, `{message}`) and never returns an empty string.
 */
export function readErrorMessage(payload: unknown, status = 0): string {
  if (payload !== null && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const error = record.error;
    if (typeof error === 'string' && error.trim().length > 0) return truncateMessage(error);
    if (error !== null && typeof error === 'object') {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === 'string' && message.trim().length > 0) return truncateMessage(message);
    }
    const direct = record.message;
    if (typeof direct === 'string' && direct.trim().length > 0) return truncateMessage(direct);
  }
  if (status >= 500) return 'The server reported an internal error. Check the server output.';
  if (status > 0) return `The request failed with HTTP ${status}.`;
  return 'The request failed.';
}

export interface ParsedBody {
  ok: boolean;
  value?: unknown;
}

/**
 * Parse a response body without ever throwing. An empty body is `ok: false`: every console
 * endpoint returns JSON, so an empty 200 means a proxy or a crashed handler mangled it.
 */
export function parseJsonBody(text: string): ParsedBody {
  if (text.trim().length === 0) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** Read `data` out of a C4 success envelope. */
export function unwrapData<T>(payload: unknown): T {
  if (payload === null || typeof payload !== 'object' || !('data' in payload)) {
    throw new ApiError('The server returned an unexpected response shape.', 0, 'protocol');
  }
  return (payload as { data: T }).data;
}

/** Read `{data, nextCursor}` out of a C4 list envelope. */
export function unwrapList<T>(payload: unknown): { data: T[]; nextCursor: string | null } {
  if (payload === null || typeof payload !== 'object' || !('data' in payload)) {
    throw new ApiError('The server returned an unexpected response shape.', 0, 'protocol');
  }
  const data = (payload as { data: unknown }).data;
  if (!Array.isArray(data)) {
    throw new ApiError('The server returned a list where an object was expected.', 0, 'protocol');
  }
  const cursor = parseNextCursor((payload as { nextCursor?: unknown }).nextCursor);
  return { data: data as T[], nextCursor: cursor };
}

export interface AdminRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Extra request headers (the Agent content reveal sends `x-aragon-reveal`). */
  headers?: Record<string, string>;
}

/** Which published surface a request targets; the base path and 401 policy follow it. */
type RequestScope = 'admin' | 'auth' | 'me' | 'capability' | 'billing';

/** The prefix each scope appends its path to. */
const SCOPE_BASES: Readonly<Record<RequestScope, string>> = {
  admin: ADMIN_API_BASE,
  auth: AUTH_API_BASE,
  me: ME_API_BASE,
  capability: CAPABILITY_API_BASE,
  billing: BILLING_API_BASE,
};

/**
 * Turn a failed response into the typed error this module promises.
 *
 * The 401 policy is why the scope is threaded through, and it is keyed on the scope, never
 * on a path alone:
 *  - `/api/auth/**` answers 401 for bad credentials, not for an expired session; raising the
 *    signal there would reopen the dialog the visitor is already using.
 *  - `/api/admin/**` and `/api/me/**` answer 401 when the session is gone. The signal is raised
 *    here, the only place the status is read, so a mutation reaches the shell like a query.
 *  - C3 keeps sign-in on the administrator scope and a wrong password is a credential failure
 *    too, so that one call is exempt. Requiring `scope === 'admin'` keeps a future member-scope
 *    `POST /api/me/session` from answering 401 without ever telling the shell.
 */
function buildFailure(
  scope: RequestScope,
  path: string,
  method: string,
  status: number,
  parsed: ParsedBody,
): ApiError {
  const body = parsed.ok ? parsed.value : null;
  if (status === 401) {
    if (scope === 'auth') return new ApiError(readErrorMessage(body, 401), 401, 'http');
    const isSignIn = scope === 'admin' && path === '/session' && method === 'POST';
    if (!isSignIn) notifySessionExpired();
    return new ApiError(SESSION_EXPIRED_MESSAGE, 401, 'http');
  }
  return new ApiError(readErrorMessage(body, status), status, 'http', readErrorExtra(body));
}

/** `code` and `actual` of an error envelope; both optional. */
function readErrorExtra(
  body: unknown,
): { code?: string; actual?: number; details?: Record<string, unknown> } {
  if (body === null || typeof body !== 'object') return {};
  const error = (body as Record<string, unknown>).error;
  if (error === null || typeof error !== 'object') return {};
  const { code, actual, details } = error as Record<string, unknown>;
  return {
    details:
      details !== null && typeof details === 'object' && !Array.isArray(details)
        ? (details as Record<string, unknown>)
        : undefined,
    code: typeof code === 'string' ? code : undefined,
    actual: typeof actual === 'number' && Number.isFinite(actual) ? actual : undefined,
  };
}

/**
 * Perform one request and resolve the parsed JSON body.
 * `path` is relative to the scope's base and may carry a query string.
 */
async function fetchResponse(
  scope: RequestScope,
  path: string,
  options: AdminRequestOptions,
  accept: string,
): Promise<Response> {
  const { method = 'GET', body, signal } = options;
  const headers: Record<string, string> = { accept, ...options.headers };
  if (body !== undefined) headers['content-type'] = 'application/json';
  try {
    return await fetch(`${SCOPE_BASES[scope]}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // C3: the session lives in an HttpOnly cookie, so it must ride along.
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError(
      'Unable to reach the console API. Check that the server is running.',
      0,
      'network',
    );
  }
}

async function sendRequest(
  scope: RequestScope,
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  const { method = 'GET' } = options;
  const response = await fetchResponse(scope, path, options, 'application/json');

  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  const parsed = parseJsonBody(text);

  if (!response.ok) throw buildFailure(scope, path, method, response.status, parsed);

  /*
   * `DELETE /api/admin/model-routes/[id]` answers 204, which carries no body by
   * definition. Treating that as a protocol fault would report a successful delete as a
   * failure, so a bodyless success resolves to `null` and the caller decides what (if
   * anything) it needs back.
   */
  if (response.status === 204 || response.status === 205) return null;

  if (!parsed.ok) {
    throw new ApiError(
      'The server returned an empty or malformed response.',
      response.status,
      'protocol',
    );
  }
  return parsed.value;
}

/** A downloaded file: its bytes and the name the server suggested (if any). */
export interface BlobResponse {
  blob: Blob;
  filename: string | null;
}

/** `filename` of a `Content-Disposition` header, or `null`. */
export function parseContentDispositionFilename(header: string | null): string | null {
  if (header === null) return null;
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  if (!match || match[1] === undefined) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return match[1].trim() || null;
  }
}

/**
 * Admin request whose answer is a file (the CSV export). It shares the transport's
 * request options, cookie handling and 401 policy; only the success body differs.
 */
export async function requestBlob(
  path: string,
  options: AdminRequestOptions = {},
): Promise<BlobResponse> {
  const { method = 'GET' } = options;
  const response = await fetchResponse('admin', path, options, '*/*');
  if (!response.ok) {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    throw buildFailure('admin', path, method, response.status, parseJsonBody(text));
  }
  const blob = await response.blob();
  const filename = parseContentDispositionFilename(response.headers.get('content-disposition'));
  return { blob, filename };
}

/** Admin request; a 401 raises the session-expiry signal. */
export async function adminRequest(
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  return sendRequest('admin', path, options);
}

/** Account request (C-AUTH-WIRE): guests call these, so a 401 is a credential failure. */
export async function authRequest(
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  return sendRequest('auth', path, options);
}

/**
 * Self-service request (C-ME-KEYS-WIRE / C-ME-API): same transport, envelopes and 401 policy
 * as the administrator surface - a 401 here means the session is gone - only the prefix differs.
 */
export async function meRequest(
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  return sendRequest('me', path, options);
}

/**
 * Media client request (`/api/v1/**` with the session cookie): same transport, envelopes and
 * 401 policy as the other scopes, only the prefix differs.
 */
export async function capabilityRequest(
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  return sendRequest('capability', path, options);
}

/** Public billing request (the plan catalog): same transport and envelopes, no session needed. */
export async function billingRequest(
  path: string,
  options: AdminRequestOptions = {},
): Promise<unknown> {
  return sendRequest('billing', path, options);
}

/**
 * Self-service request whose answer is a file (the member's memory or data export). Same
 * cookie handling and 401 policy as {@link meRequest}; only the success body differs.
 */
export async function requestMeBlob(
  path: string,
  options: AdminRequestOptions = {},
): Promise<BlobResponse> {
  const { method = 'GET' } = options;
  const response = await fetchResponse('me', path, options, '*/*');
  if (!response.ok) {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    throw buildFailure('me', path, method, response.status, parseJsonBody(text));
  }
  const blob = await response.blob();
  const filename = parseContentDispositionFilename(response.headers.get('content-disposition'));
  return { blob, filename };
}
