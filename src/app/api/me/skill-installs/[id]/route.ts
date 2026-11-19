import { withInstallAuth, ok, assertEmptyRequest } from '@/lib/skill-install/http';
import { getOwnInstallation, revokeOwnInstallation } from '@/lib/skill-install/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
interface RouteContext { params: Promise<{ id: string }> }

export async function GET(request: Request, route: RouteContext): Promise<Response> {
  return withInstallAuth(request, async (_incoming, context) => {
    await assertEmptyRequest(request);
    return ok(getOwnInstallation({ ownerUserId: context.user.id, id: (await route.params).id }));
  });
}

export async function DELETE(request: Request, route: RouteContext): Promise<Response> {
  return withInstallAuth(request, async (_incoming, context) => {
    await assertEmptyRequest(request);
    return ok(revokeOwnInstallation({ ownerUserId: context.user.id, id: (await route.params).id }));
  });
}
