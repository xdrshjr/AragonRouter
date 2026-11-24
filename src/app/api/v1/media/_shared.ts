/**
 * Shared plumbing of the `/api/v1/media/**` routes (spec §5.1 iron rules 4 and 6).
 *
 * A route is deliberately thin: authenticate, parse, call the gateway, wrap the result. The
 * three things every route must agree on live here exactly once:
 *
 *  - `withMediaCaller`  - the single caller-authentication entry point;
 *  - `readMediaBody`    - the bounded JSON read (its own limit, not the 32 MiB relay one);
 *  - `respondToMediaError` - every error class -> status + stable code, as a table (L-3 / L-4).
 *
 * The file name starts with an underscore on purpose: Next does not treat it as a route.
 */

import {
  authorizeMediaCaller,
  mediaFail,
  type MediaAuthOptions,
  ok,
  parseJsonBody,
  type MediaCaller,
} from '@/lib/api-helpers';
import { getMediaRequestMaxBytes } from '@/lib/env';
import { EgressError } from '@/lib/egress/types';
import { failureToHttp } from '@/lib/media/classify';
import {
  AdapterContractError,
  CapabilityRequestError,
  MEDIA_ERROR_STATUS,
  MediaError,
  MediaValidationError,
} from '@/lib/media/errors';
import { searchCapability, type SearchKind } from '@/lib/media/gateway';
import { CLIENT_FAILURE_MESSAGES, EGRESS_UNAVAILABLE_MESSAGE } from '@/lib/media/logging';

/** Retry hint for an upstream that rate-limited us without saying how long to wait. */
const DEFAULT_UPSTREAM_RETRY_SECONDS = 30;

interface ErrorMapper {
  matches: (error: unknown) => boolean;
  respond: (error: never) => Response;
}

/** Build a mapper row: one error class, one way to answer it. */
function mapper<T>(
  matches: (error: unknown) => error is T,
  respond: (error: T) => Response,
): ErrorMapper {
  return { matches, respond: respond as (error: never) => Response };
}

function respondToCapabilityFailure(error: CapabilityRequestError): Response {
  const mapped = failureToHttp(error.failure);
  const retryAfterSeconds =
    error.failure === 'rate_limited'
      ? Math.ceil((error.retryAfterMs ?? DEFAULT_UPSTREAM_RETRY_SECONDS * 1000) / 1000)
      : undefined;
  // One question decides `retryable`, and it is not "which code is this": did any byte of the
  // request leave the machine? `unreachable` is a connect-phase failure (nothing was sent, so a
  // retry is free and nothing was billed); `upstream_error` means the provider already answered and
  // may have billed, which must never be retried silently. Four situations share the code
  // `upstream_unavailable`, so a client cannot derive this from the code (spec CG 4.7).
  return mediaFail(mapped.code, CLIENT_FAILURE_MESSAGES[error.failure], mapped.status, {
    retryAfterSeconds,
    extra: { retryable: error.failure === 'unreachable' },
  });
}

/** The request field an error names, when it names one. */
function readFieldOf(error: Error): string | undefined {
  const { field } = error as { field?: unknown };
  return typeof field === 'string' && field.length > 0 ? field : undefined;
}

/**
 * Point at the offending request field (spec §7.5: "the message names the field"). The
 * gateway's field readers word their problem without the name (`must be a non-empty
 * string`) and keep the name in `field`, which `mediaErrorResponse` would drop.
 */
function nameField(message: string, field: string | undefined): string {
  return field === undefined || message.includes(field) ? message : `${field}: ${message}`;
}

function respondToMediaFault(error: MediaError): Response {
  const field = readFieldOf(error);
  return mediaFail(error.code, nameField(error.message, field), error.status, {
    retryAfterSeconds: error.retryAfterSeconds,
    extra: field === undefined ? error.extra : { ...error.extra, field },
  });
}

function respondToAdapterContract(error: AdapterContractError): Response {
  const field = readFieldOf(error);
  return mediaFail(error.code, nameField(error.message, field), MEDIA_ERROR_STATUS[error.code], {
    extra: field === undefined ? undefined : { field },
  });
}

/**
 * Error classes in the order they are tried. `MediaError` (which every typed client error,
 * `MediaValidationError` included, extends) comes first: a field-validation failure is a 400
 * with its own code, never a 500 (lesson L-4).
 */
const ERROR_MAPPERS: readonly ErrorMapper[] = [
  mapper((e): e is MediaError => e instanceof MediaError, respondToMediaFault),
  mapper(
    (e): e is CapabilityRequestError => e instanceof CapabilityRequestError,
    respondToCapabilityFailure,
  ),
  mapper(
    (e): e is EgressError => e instanceof EgressError,
    // The same question, asked about the tunnel: `requestSent` is true only once the request had
    // been handed to the socket, so a plan that never reached a node (empty pool, pinned node gone,
    // engine down) is free to repeat and must not be sold as "already billed" (spec CG 4.7).
    (error) =>
      mediaFail('egress_unavailable', EGRESS_UNAVAILABLE_MESSAGE, 503, {
        extra: { retryable: error.requestSent === false },
      }),
  ),
  mapper(
    (e): e is AdapterContractError => e instanceof AdapterContractError,
    respondToAdapterContract,
  ),
];

/**
 * Turn anything a gateway call can throw into the response a client sees.
 *
 * The final 500 is reserved for genuinely unexpected exceptions, which are logged (never
 * echoed): a client error answered with 500 is a defect, and the table above is what keeps
 * that from drifting.
 */
export function respondToMediaError(error: unknown, label: string): Response {
  for (const entry of ERROR_MAPPERS) {
    if (entry.matches(error)) return entry.respond(error as never);
  }
  console.error(`[media] unexpected error in ${label}:`, error);
  return mediaFail('internal_error', 'internal server error', 500);
}

export type MediaHandler = (caller: MediaCaller, request: Request) => Promise<Response>;

/**
 * Authenticate the caller, run the handler and map whatever it throws.
 *
 * @param label names the route in the server log if the handler fails unexpectedly.
 * @param options `allowPass` lets a capability pass in; a route must opt in explicitly.
 */
export async function withMediaCaller(
  request: Request,
  label: string,
  handler: MediaHandler,
  options: MediaAuthOptions = {},
): Promise<Response> {
  const authorization = authorizeMediaCaller(request, options);
  if (!authorization.ok) return authorization.response;
  try {
    return await handler(authorization.caller, request);
  } catch (error) {
    return respondToMediaError(error, label);
  }
}

/**
 * Read the JSON object body of a media POST.
 *
 * @throws MediaValidationError `request_too_large` (413) or `invalid_request` (400).
 */
export async function readMediaBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await parseJsonBody(request, getMediaRequestMaxBytes());
  if (parsed.ok) return parsed.body;
  throw new MediaValidationError(
    parsed.message,
    parsed.status === 413 ? 'request_too_large' : 'invalid_request',
  );
}

/**
 * Serve one of the three search routes. The path segment alone decides the capability, so
 * the three route files differ only in the `kind` they pass.
 *
 * @returns `200 {data: {items, total, hasMore, nextCursor, attribution}}`.
 */
export async function handleSearchRequest(request: Request, kind: SearchKind): Promise<Response> {
  return withMediaCaller(
    request,
    `search.${kind}`,
    async (caller) => {
      const body = await readMediaBody(request);
      const result = await searchCapability({
        caller,
        kind,
        body,
        path: `/api/v1/media/search/${kind}`,
        signal: request.signal,
      });
      return ok(result);
    },
    { allowPass: true },
  );
}

export { readIntegerInRange, readOneOf, readRequiredText } from '@/lib/media/gateway/fields';
