import { withInstallAuth, ok, readInstallBody, assertCreationOrigin,
  assertEmptyRequest } from '@/lib/skill-install/http';
import { validateInstallInput } from '@/lib/skill-install/validation';
import { issueInstallation, listOwnInstallations } from '@/lib/skill-install/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return withInstallAuth(request, async (_incoming, context) => {
    await assertEmptyRequest(request);
    return ok(listOwnInstallations({ ownerUserId: context.user.id }));
  });
}

export function POST(request: Request): Promise<Response> {
  return withInstallAuth(request, async (_incoming, context) => {
    const input = validateInstallInput(await readInstallBody(request));
    assertCreationOrigin(request, input.baseUrl);
    return ok(issueInstallation({ ...input, ownerUserId: context.user.id,
      sessionId: context.session.id }), 201);
  });
}
