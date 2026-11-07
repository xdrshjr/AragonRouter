import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { EgressError, type EgressAttempt } from '@/lib/egress/types';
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
      // The probe leaves where the real traffic leaves: testing a key from the server IP
      // while the provider is bound to an airport would prove nothing.
      const egress = attemptForProvider(id);
      if (egress instanceof Response) return egress;
      const result = await probeCredential(id, credentialId, {
        actor: actionContext(auth).actor,
        egress,
      });
      const credential = getCredential(id, credentialId);
      if (!credential) return fail('credential not found', 404);
      return ok({ credential, result });
    });
  });
}

/** The first egress position of this provider, or the 503 to answer when it has none. */
function attemptForProvider(providerId: string): EgressAttempt | Response {
  try {
    return resolveEgressPlan(providerId).attemptAt(0);
  } catch (error) {
    if (!(error instanceof EgressError)) throw error;
    // An empty pool with fallback off is the design's "no node, no upstream call" answer.
    return fail(error.message, 503);
  }
}
