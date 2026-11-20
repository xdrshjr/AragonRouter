import { ok } from '@/lib/api-helpers';
import { readBody, readOptionalBody, requireConfirm, withAgentAdmin } from '@/lib/agent/http';
import { deleteGuidanceAs, updateGuidanceAs } from '@/lib/agent/guidance/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** Partial update; the revision moves only when the text changes. */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, async (incoming, auth) => {
    const item = updateGuidanceAs(auth.user.id, id, await readBody(incoming));
    return ok({ item });
  });
}

/** Delete one entry; needs `{ "confirm": true }`. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, async (incoming, auth) => {
    requireConfirm(await readOptionalBody(incoming));
    deleteGuidanceAs(auth.user.id, id);
    return ok({ deleted: true });
  });
}
