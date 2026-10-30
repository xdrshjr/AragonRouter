import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { getCredential, probeCredential } from '@/lib/provider-credentials';
import { actionContext, guardCredentials, type CredentialsRouteContext } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Test one credential against `GET {baseUrl}/v1/models` (5 s budget) and book the
 * result. A test of the same credential already running answers 409. Response:
 * `{credential, result}`; the key is never part of either.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id, credentialId = '' } = await context.params;
    return guardCredentials(async () => {
      const result = await probeCredential(id, credentialId, { actor: actionContext(auth).actor });
      const credential = getCredential(id, credentialId);
      if (!credential) return fail('credential not found', 404);
      return ok({ credential, result });
    });
  });
}
