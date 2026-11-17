import { ok, okList } from '@/lib/api-helpers';
import { createProvider } from '@/lib/media/providers/crud';
import { listProviders } from '@/lib/media/providers/repository';
import { CAPABILITY_IDS } from '@/lib/media/types';
import { describeProviders } from '@/lib/media/view';
import {
  adminActorOf,
  readAdminBody,
  readQueryChoice,
  withMediaAdmin,
} from '../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The upstream instances, in console order, each with its credential-pool counters, egress
 * summary, live-job count and the last probe / live-test result. `?capabilityId=` narrows
 * the list to one capability.
 *
 * @returns `200 {data: ProviderDto[]}`; `400` for a capability id outside the six.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const capabilityId = readQueryChoice(params, 'capabilityId', CAPABILITY_IDS);
    return okList(describeProviders(listProviders(capabilityId), Date.now()));
  });
}

/**
 * Create an upstream. It starts with an empty credential pool and a direct egress; the
 * natural set-up flow is "create (not enabled) -> add a key -> test -> enable".
 *
 * Body: `{capabilityId, preset, name, baseUrl?, params?, timeoutMs?, keyStrategy?,
 * keyMaxAttempts?, enabled?}`; every field is validated by the library (the base URL must be
 * `https`, the parameters must fit the preset).
 *
 * @returns `201 {data: ProviderDto}`; `400` for a bad field or a full capability; `409
 *   conflict` when the name is taken inside the capability (case-insensitively).
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const body = await readAdminBody(incoming);
    const row = createProvider(
      {
        capabilityId: body.capabilityId,
        preset: body.preset,
        name: body.name,
        baseUrl: body.baseUrl,
        params: body.params,
        timeoutMs: body.timeoutMs,
        keyStrategy: body.keyStrategy,
        keyMaxAttempts: body.keyMaxAttempts,
        enabled: body.enabled,
      },
      { actor: adminActorOf(auth) },
    );
    return ok(describeProviders([row], Date.now())[0], 201);
  });
}
