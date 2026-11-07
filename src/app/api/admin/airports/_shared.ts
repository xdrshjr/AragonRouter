import { fail, notFound, parseJsonBody, type ParsedBody } from '@/lib/api-helpers';
import { AirportNotFoundError, AirportValidationError } from '@/lib/egress/airports/crud';
import { requireAirportRow } from '@/lib/egress/airports/repository';
import { NodeNotFoundError, type NodeListFilters } from '@/lib/egress/nodes/repository';
import { SubscriptionFetchError } from '@/lib/egress/subscribe/fetch';
import { AirportSyncBusyError } from '@/lib/egress/subscribe/sync';
import { EgressError } from '@/lib/egress/types';
import type { AuthContext } from '@/lib/types';

/**
 * Shared pipeline of the C-EGRESS admin surface: the 14 handlers under `admin/airports`,
 * `admin/nodes`, `admin/egress` and `admin/providers/[id]/egress`.
 *
 * It lives in `admin/airports/` because that is where the design puts it, but every route of
 * the feature imports it: one error table plus one query reader is what keeps the four
 * folders from answering the same condition with different status codes.
 *
 * Nothing here reads a subscription URL, a node credential or a node address: the domain
 * errors below already carry a redacted, caller-safe message, and this module only picks the
 * status code. That is why the mapping can be shared safely - there is no second place where
 * a secret could leak into an error body.
 */

/**
 * Turn an error thrown by the egress kernel into the C4 envelope.
 *
 * Order matters: `AirportValidationError` is the kernel's "the caller sent something
 * unusable" (400). A missing airport or node is a 404 and never an existence oracle - both
 * are answered from the same table, so an unknown id and a deleted one read the same. A busy
 * sync is a 409 (retry later, nothing is broken), a failed subscription fetch is a 502 (the
 * upstream is at fault, not this gateway) and a dial failure is a 503 (no usable exit).
 *
 * Anything unexpected is rethrown so `withAdmin` answers a plain 500 instead of blaming the
 * request for a server-side fault.
 */
function describeAirportError(error: unknown): Response {
  if (error instanceof AirportValidationError) return fail(error.message, 400);
  if (error instanceof AirportNotFoundError || error instanceof NodeNotFoundError) {
    return notFound(error.message);
  }
  if (error instanceof AirportSyncBusyError) return fail(error.message, 409);
  if (error instanceof SubscriptionFetchError) return fail(error.message, 502);
  if (error instanceof EgressError) return fail(error.message, 503);
  throw error;
}

/** Run a handler body and map the egress domain errors (400 / 404 / 409 / 502 / 503). */
export async function guardAirports(
  work: () => Promise<Response> | Response,
): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    return describeAirportError(error);
  }
}

/**
 * The actor stored on a sync run row.
 *
 * A username, not a user id: `airport_sync_runs.actor` also holds `patrol`, and the console
 * shows the column verbatim, so both writers have to produce a human-readable value.
 */
export function actionContext(auth: AuthContext): string {
  return auth.user.username;
}

/**
 * `404 {error:{message:'airport not found'}}` unless the airport exists, else `null`.
 *
 * Every sub-resource handler calls this first, so a request for a deleted airport cannot
 * reach a body parser or a probe: answering 404 up front keeps the sub-resources from looking
 * like they exist for the duration of a slow operation.
 */
export function requireAirportOr404(id: string): Response | null {
  try {
    requireAirportRow(id);
    return null;
  } catch {
    return notFound('airport not found');
  }
}

/** The unconditional 204 of a successful delete; 204 carries no envelope by definition. */
export function noContent(): Response {
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

/**
 * Parse a request body, treating a genuinely absent body as `{}`.
 *
 * Three endpoints document every field as optional (`sync`, `test`, `restart`), and the
 * console's quick actions post no body at all. A *present* body still has to be honest JSON
 * of an object: the 400/413 answers of `parseJsonBody` are relayed unchanged.
 */
export async function parseOptionalBody(request: Request): Promise<ParsedBody> {
  if (request.body === null) return { ok: true, body: {} };
  return parseJsonBody(request);
}

/**
 * `enabled=true|false|1|0` from the query string, `null` when the filter is absent.
 *
 * A present but unreadable value is a 400 rather than a silent "no filter": defaulting would
 * make the console show a filtered list while the operator believes it is showing all of them.
 *
 * @throws AirportValidationError when the value is not a boolean spelling.
 */
export function readEnabledFilter(query: URLSearchParams): boolean | null {
  const raw = query.get('enabled');
  if (raw === null) return null;
  const text = raw.trim().toLowerCase();
  if (text.length === 0) return null;
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  throw new AirportValidationError('enabled must be true or false');
}

function isTruthyFlag(raw: string | null): boolean {
  if (raw === null) return false;
  const text = raw.trim().toLowerCase();
  return text === 'true' || text === '1';
}

/**
 * The node list filters shared by `GET .../[id]/nodes` and `GET /api/admin/nodes/ids`.
 *
 * Both endpoints must select the same rows for the same query string, otherwise "select all
 * M nodes" would act on a different set than the page the operator is looking at. Values are
 * passed through as strings: `listNodeRows` owns the normalization and treats an unknown
 * `health` or `protocol` as "no match" instead of inventing a 400 for a stale console tab.
 *
 * @param query the search parameters of the request.
 * @param airportId fixed scope for the airport-scoped endpoint; omitted by the global one.
 */
export function readNodeFilters(
  query: URLSearchParams,
  airportId?: string,
): NodeListFilters {
  return {
    airportId: airportId ?? query.get('airportId'),
    search: query.get('search'),
    health: query.get('health'),
    protocol: query.get('protocol'),
    enabled: readEnabledFilter(query),
    onlyUnhealthy: isTruthyFlag(query.get('onlyUnhealthy')),
    limit: query.get('limit'),
    cursor: query.get('cursor'),
  };
}
