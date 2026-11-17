import { okList } from '@/lib/api-helpers';
import { listCapabilityEvents } from '@/lib/media/credentials/events';
import { describeEvents } from '@/lib/media/view';
import { requireCapabilityId, withMediaAdmin } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CapabilityEventsRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Everything that happened to one capability, newest first: its own switch, tier grants and
 * quotas (events with no upstream) and every upstream's health, key, test and settings
 * changes, including those of upstreams that have since been deleted.
 *
 * Query: `limit`, `cursor` (the previous `nextCursor`), `kind`, and `providerId`. A missing
 * `providerId` means everything; an empty one (`providerId=`) means only the capability-level
 * events, which is why the value is read as it is instead of through a helper that turns a
 * blank into "not given". Event details were scrubbed of key-shaped strings when written.
 *
 * @returns `200 {data: EventDto[], nextCursor}`; `404` for an id outside the six
 *   capabilities; `400` for a bad `limit`, `kind` or `cursor`.
 */
export async function GET(
  request: Request,
  context: CapabilityEventsRouteContext,
): Promise<Response> {
  return withMediaAdmin(request, async (incoming) => {
    const capabilityId = requireCapabilityId((await context.params).id);
    const params = new URL(incoming.url).searchParams;
    const page = listCapabilityEvents({
      capabilityId,
      providerId: params.get('providerId') ?? undefined,
      kind: params.get('kind'),
      limit: params.get('limit'),
      cursor: params.get('cursor'),
    });
    return okList(describeEvents(page.data), page.nextCursor);
  });
}
