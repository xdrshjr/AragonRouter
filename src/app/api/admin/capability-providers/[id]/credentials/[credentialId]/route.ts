import { ok } from '@/lib/api-helpers';
import {
  deleteCapabilityCredential,
  updateCapabilityCredential,
} from '@/lib/media/credentials/crud';
import { describeCredential } from '@/lib/media/view';
import { noContent } from '../../../../airports/_shared';
import { adminActorOf, readAdminBody, withMediaAdmin } from '../../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CredentialRouteContext {
  params: Promise<{ id: string; credentialId: string }>;
}

/**
 * Patch a credential: any of `label`, `note`, `enabled`, `expiresAt` (ISO 8601 or
 * `YYYY-MM-DD`, `null` clears), `rpmLimit` (`null` clears) and `position`. The secret itself
 * cannot be changed here: replace a key by adding the new one and deleting the old.
 *
 * @returns `200 {data: CredentialDto}`; `404` when the upstream or the credential (of that
 *   upstream) does not exist; `400` for a malformed field.
 */
export async function PATCH(request: Request, context: CredentialRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id, credentialId } = await context.params;
    const body = await readAdminBody(incoming);
    const row = updateCapabilityCredential(
      id,
      credentialId,
      {
        label: body.label,
        note: body.note,
        enabled: body.enabled,
        expiresAt: body.expiresAt,
        rpmLimit: body.rpmLimit,
        position: body.position,
      },
      { actor: adminActorOf(auth) },
    );
    return ok(describeCredential(row, Date.now()));
  });
}

/**
 * Delete one credential. Immediate and final: there is no recycle bin, which the console's
 * confirmation says in so many words.
 *
 * @returns `204` (no body); `404` when the upstream or the credential does not exist.
 */
export async function DELETE(request: Request, context: CredentialRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (_incoming, auth) => {
    const { id, credentialId } = await context.params;
    deleteCapabilityCredential(id, credentialId, { actor: adminActorOf(auth) });
    return noContent();
  });
}
