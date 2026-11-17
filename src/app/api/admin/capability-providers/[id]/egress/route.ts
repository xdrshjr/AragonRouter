import { ok } from '@/lib/api-helpers';
import {
  getProviderEgressPublic,
  putProviderEgress,
  type ProviderEgressInput,
} from '@/lib/egress/binding';
import { appendCapabilityEvent } from '@/lib/media/credentials/events';
import { CapabilityNotFoundError } from '@/lib/media/errors';
import { getProvider } from '@/lib/media/providers/repository';
import { guardAirports } from '../../../airports/_shared';
import { adminActorOf, readAdminBody, withMediaAdmin } from '../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * How one media upstream leaves the building (spec 5.12). Exactly the shape of
 * `/api/admin/providers/{id}/egress`: the binding tables differ, the contract does not, so
 * the console's egress dialog serves both through two injected callbacks.
 *
 * Both handlers answer `404` for an unknown upstream - a binding cannot be read or written
 * for a row that does not exist, so a stale tab learns that instead of creating an orphan.
 * `ProviderEgressPublic` names the airports and counts their nodes; it never contains a node
 * address or a subscription URL.
 */

interface EgressRouteContext {
  params: Promise<{ id: string }>;
}

/** `200 {data: ProviderEgressPublic}`; an unbound upstream reads as `mode: 'direct'`. */
export async function GET(request: Request, context: EgressRouteContext): Promise<Response> {
  return withMediaAdmin(request, async () => {
    const { id } = await context.params;
    if (!getProvider(id)) throw new CapabilityNotFoundError('upstream not found');
    return guardAirports(() => ok(getProviderEgressPublic({ kind: 'capability', id })));
  });
}

/**
 * Replace an upstream's egress binding.
 *
 * Body: `{mode, strategy?, airportIds?, pinnedNodeId?, allowDirectFallback?}` - the whole
 * binding, so a `PUT` is a full statement of intent rather than a merge. `mode: 'airport'`
 * with no airport is a `400`: that state looks bound while every request still leaves from
 * the server IP. The change is written to the upstream's activity timeline.
 *
 * @returns `200 {data: ProviderEgressPublic}`; `404` for an unknown upstream; `400` for an
 *   unknown strategy, airport or pinned node, an empty airport list in airport mode, or
 *   malformed JSON.
 */
export async function PUT(request: Request, context: EgressRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const provider = getProvider(id);
    if (!provider) throw new CapabilityNotFoundError('upstream not found');
    const body = await readAdminBody(incoming);
    return guardAirports(() => {
      const binding = putProviderEgress(
        { kind: 'capability', id },
        body as unknown as ProviderEgressInput,
      );
      appendCapabilityEvent({
        capabilityId: provider.capability_id,
        providerId: id,
        label: provider.name,
        kind: 'provider_updated',
        detail: `egress ${binding.mode}`,
        actor: adminActorOf(auth),
      });
      return ok(binding);
    });
  });
}
