import { ok } from '@/lib/api-helpers';
import { deleteProvider, updateProvider } from '@/lib/media/providers/crud';
import { requireProvider } from '@/lib/media/providers/repository';
import { describeProviders } from '@/lib/media/view';
import { noContent } from '../../airports/_shared';
import { adminActorOf, readAdminBody, withMediaAdmin } from '../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ProviderRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * One upstream with its pool counters, egress summary and live-job count.
 *
 * @returns `200 {data: ProviderDto}`; `404 not_found` for an unknown id.
 */
export async function GET(request: Request, context: ProviderRouteContext): Promise<Response> {
  return withMediaAdmin(request, async () => {
    const { id } = await context.params;
    return ok(describeProviders([requireProvider(id)], Date.now())[0]);
  });
}

/**
 * Patch an upstream: any of `name`, `baseUrl`, `params` (merged over the stored ones),
 * `timeoutMs`, `keyStrategy`, `keyMaxAttempts`, `enabled` and `position` (the 0-based index
 * inside its capability; the others shift to make room). Changing the endpoint clears the
 * earlier test results, which no longer describe it.
 *
 * @returns `200 {data: ProviderDto}`; `404` for an unknown id; `400` for a malformed field;
 *   `409 conflict` when the new name is taken inside the capability.
 */
export async function PATCH(request: Request, context: ProviderRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const body = await readAdminBody(incoming);
    const row = updateProvider(
      id,
      {
        name: body.name,
        baseUrl: body.baseUrl,
        params: body.params,
        timeoutMs: body.timeoutMs,
        keyStrategy: body.keyStrategy,
        keyMaxAttempts: body.keyMaxAttempts,
        enabled: body.enabled,
        position: body.position,
      },
      { actor: adminActorOf(auth) },
    );
    return ok(describeProviders([row], Date.now())[0]);
  });
}

/**
 * Delete an upstream together with its credentials and egress binding. Its queued and
 * running jobs are marked `cancelled` first (the upstream keeps running them and still bills
 * them; the gateway only stops waiting). Finished jobs and the event timeline stay as
 * evidence. Immediate and final: there is no recycle bin.
 *
 * @returns `204` (no body); `404 not_found` for an unknown id.
 */
export async function DELETE(request: Request, context: ProviderRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (_incoming, auth) => {
    const { id } = await context.params;
    deleteProvider(id, { actor: adminActorOf(auth) });
    return noContent();
  });
}
