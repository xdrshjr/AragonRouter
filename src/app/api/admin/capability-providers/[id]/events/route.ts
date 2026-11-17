import { okList } from '@/lib/api-helpers';
import { listCapabilityEvents } from '@/lib/media/credentials/events';
import { describeEvents } from '@/lib/media/view';
import { readQueryText, withMediaAdmin } from '../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface EventsRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * The activity timeline of one upstream, newest first: health changes, credential edits,
 * tests, egress and settings changes.
 *
 * Query: `limit`, `cursor` (the previous `nextCursor`), `kind` and `credentialId`. There is no
 * 404 for an unknown upstream on purpose: the timeline outlives a deleted upstream (its own
 * `provider_removed` entry is the evidence of what happened), so it stays readable by id.
 * Event details are scrubbed of key-shaped strings when they are written.
 *
 * @returns `200 {data: EventDto[], nextCursor}`; `400` for a bad `limit`, `kind` or `cursor`.
 */
export async function GET(request: Request, context: EventsRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const params = new URL(incoming.url).searchParams;
    const page = listCapabilityEvents({
      providerId: id,
      credentialId: readQueryText(params, 'credentialId'),
      kind: params.get('kind'),
      limit: params.get('limit'),
      cursor: params.get('cursor'),
    });
    return okList(describeEvents(page.data), page.nextCursor);
  });
}
