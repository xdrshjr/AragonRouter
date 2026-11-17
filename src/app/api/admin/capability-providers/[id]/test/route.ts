import { ok } from '@/lib/api-helpers';
import { probeProvider } from '@/lib/media/credentials/probe';
import { runLiveTest } from '@/lib/media/livetest';
import { describeProbeResult } from '@/lib/media/view';
import {
  adminActorOf,
  readAdminBody,
  readChoice,
  readOptionalBoolean,
  readOptionalString,
  withMediaAdmin,
} from '../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface TestRouteContext {
  params: Promise<{ id: string }>;
}

const TEST_MODES = ['probe', 'live'] as const;

/**
 * Test an upstream, at one of two depths (spec 5.10).
 *
 * Body: `{mode: 'probe' | 'live', credentialId?: string, confirmBilled?: boolean}`.
 *
 *  - `probe` is the free key check of the preset; its result is also stored on the upstream
 *    (`lastTest`), where it feeds the readiness `degraded` judgement. Answer:
 *    `{data: ProbeResultDto}`.
 *  - `live` runs the capability's fixed minimal sample end to end through the upstream's own
 *    egress plan. The billed capabilities (image, video, speech) need `confirmBilled: true`,
 *    otherwise `400 confirm_required`. A failed sample is still a `200` whose
 *    `{data: LiveTestResultDto}` says `ok: false` and why; it is a result, not an error.
 *
 * Without `credentialId` the first serviceable credential is used. Both depths bypass the
 * capability / upstream / credential switches (an upstream is tested before it is enabled)
 * but not this route's admin guard, the per-credential throttle (`429 probe_throttled`) or
 * the egress plan.
 *
 * @returns `404` for an unknown upstream or a credential of another one; `400 no_credential`
 *   for an empty pool.
 */
export async function POST(request: Request, context: TestRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const body = await readAdminBody(incoming);
    const mode = readChoice(body.mode, TEST_MODES, 'mode');
    const credentialId = readOptionalString(body, 'credentialId');
    const confirmBilled = readOptionalBoolean(body, 'confirmBilled');
    if (mode === 'probe') {
      const result = await probeProvider(id, { credentialId, actor: adminActorOf(auth) });
      return ok(describeProbeResult(result));
    }
    const result = await runLiveTest({
      providerId: id,
      credentialId,
      confirmBilled,
      adminUserId: auth.user.id,
    });
    return ok(result);
  });
}
