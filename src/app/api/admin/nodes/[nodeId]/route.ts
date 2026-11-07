import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { deleteNode, getNode, updateNode } from '@/lib/egress/nodes/crud';
import { guardAirports, noContent } from '../../airports/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-EGRESS: one node, addressed globally by its id (the console's node drawer and the
 * per-row actions do not know the airport id, and the id is already unique).
 *
 * All three handlers run behind `withAdmin`; a guest or a member is refused before any node
 * is read, and the refusal body carries no node field.
 */

interface NodeRouteContext {
  params: Promise<{ nodeId: string }>;
}

/** `200 {data: AirportNodePublic}` (credential masked) or `404` for an unknown id. */
export async function GET(request: Request, context: NodeRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { nodeId } = await context.params;
    return guardAirports(() => ok(getNode(nodeId)));
  });
}

/**
 * Partial update of the four fields an operator may edit by hand.
 *
 * Body: `{name?, enabled?, note?, position?}`. Everything else on a node belongs to the
 * subscription (`protocol`, `server`, `port`, credentials, parameters) and is rewritten by the
 * next sync, so accepting it here would create an edit that silently disappears.
 *
 * @returns `200 {data: AirportNodePublic}`; `404` for an unknown id; `400` for malformed JSON
 *   or an invalid field.
 */
export async function PATCH(request: Request, context: NodeRouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { nodeId } = await context.params;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardAirports(() => ok(updateNode(nodeId, parsed.body)));
  });
}

/**
 * Delete one node and recompute its airport's `node_count`.
 *
 * @returns `204` (no body) or `404` for an unknown id - the same 404 every other unreadable
 *   identifier gets, so a delete cannot be used to probe which nodes exist.
 */
export async function DELETE(request: Request, context: NodeRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { nodeId } = await context.params;
    return guardAirports(() => {
      deleteNode(nodeId);
      return noContent();
    });
  });
}
