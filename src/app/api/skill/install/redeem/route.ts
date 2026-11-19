import { installResponse, ok, readInstallBody } from '@/lib/skill-install/http';
import { validateInstallInput, validateTicket } from '@/lib/skill-install/validation';
import { redeemInstallation } from '@/lib/skill-install/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return installResponse(async () => {
    const ticket = validateTicket(request.headers.get('x-aragon-install-ticket'));
    const input = validateInstallInput(await readInstallBody(request), false);
    return ok(redeemInstallation({ ...input, ticket }));
  });
}
