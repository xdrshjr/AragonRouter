import { ok } from '@/lib/api-helpers';
import { bulkCredentialAction } from '@/lib/media/credentials/bulk';
import { adminActorOf, readAdminBody, withMediaAdmin } from '../../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface BulkRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Apply one action to many credentials of an upstream.
 *
 * Body: `{action: 'enable' | 'disable' | 'delete' | 'reset' | 'test', ids?: string[]
 * (at most 500), scope?: {status}, expectedCount?: integer}` - exactly one of `ids` and
 * `scope`. A destructive action over a `scope` ("clear the failed keys") must carry the
 * count the administrator confirmed: the server recounts, and if the pool matches a
 * different number now nothing is touched and the answer is `409 scope_changed` with the
 * real number in `error.actual`. `test` probes at most 25 keys, five at a time.
 *
 * @returns `200 {data: {affected, skipped}}`; `404` for an unknown upstream; `400` for a
 *   malformed request.
 */
export async function POST(request: Request, context: BulkRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const body = await readAdminBody(incoming);
    const result = await bulkCredentialAction(
      id,
      { action: body.action, ids: body.ids, scope: body.scope, expectedCount: body.expectedCount },
      { actor: adminActorOf(auth) },
    );
    return ok(result);
  });
}
