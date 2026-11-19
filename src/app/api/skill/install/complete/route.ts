import { installResponse, ok, readInstallBody, requireInstallKey } from '@/lib/skill-install/http';
import { closedObject, validateInstallId } from '@/lib/skill-install/validation';
import { completeInstallation } from '@/lib/skill-install/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return installResponse(async () => {
    const key = requireInstallKey(request);
    const body = closedObject(await readInstallBody(request), ['installationId']);
    return ok(completeInstallation({ installationId: validateInstallId(body.installationId),
      keyId: key.id, ownerUserId: key.ownerUserId ?? '' }));
  });
}
