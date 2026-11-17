import { ok } from '@/lib/api-helpers';
import { probeCredential } from '@/lib/media/credentials/probe';
import { requireCredential } from '@/lib/media/credentials/repository';
import { describeCredential, describeProbeResult } from '@/lib/media/view';
import { adminActorOf, withMediaAdmin } from '../../../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CredentialTestContext {
  params: Promise<{ id: string; credentialId: string }>;
}

/**
 * Probe one credential through its upstream's egress plan and book the result.
 *
 * A free key check (spec 5.10, layer 1): it proves the key is accepted, not that a model is
 * activated (only a live test proves that). Works on a disabled or expired credential and on
 * an upstream that is not enabled yet; it never changes `enabled`. A probe of the same
 * credential already running is shared, and one right after another is
 * `429 probe_throttled` with a `Retry-After`.
 *
 * @returns `200 {data: {result: ProbeResultDto, credential: CredentialDto}}` with the
 *   credential row as refreshed by the probe; `404` when the credential does not belong to
 *   the upstream.
 */
export async function POST(request: Request, context: CredentialTestContext): Promise<Response> {
  return withMediaAdmin(request, async (_incoming, auth) => {
    const { id, credentialId } = await context.params;
    // The probe addresses a credential by id alone, so the upstream is checked here.
    requireCredential(id, credentialId);
    const result = await probeCredential(credentialId, { actor: adminActorOf(auth) });
    const credential = requireCredential(id, credentialId);
    return ok({
      result: describeProbeResult(result),
      credential: describeCredential(credential, Date.now()),
    });
  });
}
