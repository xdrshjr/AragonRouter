import { fail, ok, okList, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  createAirport,
  getAirport,
  listAirports,
  type CreateAirportInput,
} from '@/lib/egress/airports/crud';
import { syncAirport } from '@/lib/egress/subscribe/sync';
import { actionContext, guardAirports, readEnabledFilter } from './_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: the airport (subscription) collection.
 *
 * Both handlers run behind `withAdmin`: a guest gets `401 {error:{message:"unauthorized"}}`
 * and a `member` `403 {error:{message:"forbidden"}}`, before any airport code runs. No answer
 * of this surface ever contains a subscription URL: `AirportPublic` carries the redacted
 * `subscriptionUrlHint` (`https://host/path?token=[redacted]`) and nothing else.
 */

/**
 * One page of airports, newest first (`limit` default 50, max 200).
 *
 * Query: `search` (name or redacted hint), `enabled=true|false`, `limit`, `cursor`
 * (`<created_at>|<id>`). Each item carries its health summary, so the console renders the
 * list without a second request.
 *
 * @returns `200 {data: AirportPublic[], nextCursor}`.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () =>
    guardAirports(() => {
      const query = new URL(request.url).searchParams;
      const page = listAirports({
        search: query.get('search'),
        enabled: readEnabledFilter(query),
        limit: query.get('limit'),
        cursor: query.get('cursor'),
      });
      return okList(page.data, page.nextCursor);
    }),
  );
}

/**
 * Create one airport, optionally syncing it straight away.
 *
 * Body: `{name, subscriptionUrl, autoSync?, syncIntervalMin?, enabled?, syncNow?}`.
 * `subscriptionUrl` is sealed (AES-256-GCM) and only its redacted hint is stored alongside;
 * the kernel rejects a duplicate name case-insensitively, a blocked or malformed URL, and an
 * out-of-range interval.
 *
 * `syncNow` runs the first sync inside the same request, so "paste a subscription and see the
 * nodes" is one round trip. A subscription problem does **not** fail the create: the airport
 * exists and the report carries `status:'failed'` plus the redacted reason, which is what the
 * console's report dialog shows (and a retry is one click away).
 *
 * @returns `201 {data:{airport, sync?}}`; `400` for malformed JSON or an invalid field;
 *   `413` for an oversized body.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming, auth) =>
    guardAirports(async () => {
      const parsed = await parseJsonBody(incoming);
      if (!parsed.ok) return fail(parsed.message, parsed.status);
      // `createAirport` is the single validating boundary for airport input (name, URL,
      // interval); casting here mirrors the model-route collection and keeps the handler thin.
      const created = createAirport(parsed.body as unknown as CreateAirportInput);
      if (parsed.body.syncNow !== true) return ok({ airport: created }, 201);
      const sync = await syncAirport({ airportId: created.id, actor: actionContext(auth) });
      // Re-read: the sync moved `lastSyncAt`, `lastSyncStatus`, `nodeCount` and the traffic
      // snapshot, and the console must not paint a stale row next to a fresh report.
      return ok({ airport: getAirport(created.id), sync }, 201);
    }),
  );
}
