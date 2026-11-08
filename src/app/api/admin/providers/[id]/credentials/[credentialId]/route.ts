import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  TRASH_TTL_MS,
  deleteCredential,
  getCredential,
  updateCredential,
} from '@/lib/provider-credentials';
import {
  actionContext,
  ensureProvider,
  guardCredentials,
  type CredentialsRouteContext,
} from '../_shared';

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
 * health), `enabled`, `makePrimary: true`, `resetHealth: true`, `note`, `expiresAt`
 * (ISO 8601 or `YYYY-MM-DD`, `null` clears) and `rpmLimit` (`null` clears).
 */
export async function PATCH(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id, credentialId = '' } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() => {
      const { label, apiKey, enabled, makePrimary, resetHealth } = parsed.body;
      const { note, expiresAt, rpmLimit } = parsed.body;
      const patch = { label, apiKey, enabled, makePrimary, resetHealth, note, expiresAt, rpmLimit };
      return ok(updateCredential(id, credentialId, patch, Date.now(), {}, actionContext(auth)));
    });
  });
}

/**
 * Delete one key; `batchId` is what `POST .../credentials/restore` takes to undo it, and
 * `restorableUntil` says how long that window lasts. Computed per request, never a
 * constant: the window has to be "now + the retention", not a fixed timestamp.
 */
export async function DELETE(
  request: Request,
  context: CredentialsRouteContext,
): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id, credentialId = '' } = await context.params;
    return guardCredentials(() => {
      const result = deleteCredential(id, credentialId, actionContext(auth));
      if (!result.deleted) return fail(NOT_FOUND, 404);
      return ok({
        id: credentialId,
        batchId: result.batchId,
        restorableUntil: new Date(Date.now() + TRASH_TTL_MS).toISOString(),
      });
    });
  });
}
