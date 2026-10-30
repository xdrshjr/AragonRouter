import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { deleteCredential, getCredential, updateCredential } from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_FOUND = 'credential not found';

/** One credential of the provider; a credential of another provider is a 404. */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id, credentialId = '' } = await context.params;
    const credential = getCredential(id, credentialId);
    return credential ? ok(credential) : fail(NOT_FOUND, 404);
  });
}

/**
 * Patch a credential: any of `label`, `apiKey` (replaces the secret and resets its
 * health), `enabled`, `makePrimary: true`, `resetHealth: true`.
 */
export async function PATCH(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id, credentialId = '' } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() => {
      const { label, apiKey, enabled, makePrimary, resetHealth } = parsed.body;
      const patch = { label, apiKey, enabled, makePrimary, resetHealth };
      return ok(updateCredential(id, credentialId, patch));
    });
  });
}

export async function DELETE(
  request: Request,
  context: CredentialsRouteContext,
): Promise<Response> {
  return withAdmin(request, async () => {
    const { id, credentialId = '' } = await context.params;
    if (!deleteCredential(id, credentialId)) return fail(NOT_FOUND, 404);
    return ok({ id: credentialId });
  });
}
