import { ok, withAuth } from '@/lib/api-helpers';
import { listApiKeyIdsForOwner } from '@/lib/apikeys';
import { computeStats, normalizeStatsRange } from '@/lib/stats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ME-API `GET /api/me/usage?range=24h|7d|30d`: the caller's own usage aggregate.
 *
 * Runs behind `withAuth` (C-GUARD), so a guest gets
 * `401 {error:{message:"unauthorized"}}` while a member - and an admin - are welcome.
 *
 * **Scope.** The payload is `computeStats` restricted to the key ids owned by the
 * authenticated account (`listApiKeyIdsForOwner`, revoked keys included, because their
 * historical rows still belong to that account), plus the rows made for the account itself
 * without a key (a Studio call carries the console session and no key). The scope is derived
 * from the session and never from a query parameter, so there is no input a caller could
 * craft to widen it. An account with neither keys nor own rows therefore gets an all-zero
 * payload rather than the instance-wide totals: the empty scope matches nothing.
 *
 * `range` follows the admin contract exactly: `24h` / `7d` / `30d`, anything else
 * (including a missing value) falls back to `7d` instead of failing - a console that
 * sends a stale range name still renders, and the response always states which range
 * was actually applied.
 */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (incoming, context) => {
    const url = new URL(incoming.url);
    const range = normalizeStatsRange(url.searchParams.get('range'));
    const apiKeyIds = listApiKeyIdsForOwner(context.user.id);
    return ok(computeStats(range, Date.now(), { apiKeyIds, ownerUserId: context.user.id }));
  });
}
