import { ok } from '@/lib/api-helpers';
import { listCapabilityGrants, setCapabilityGrant } from '@/lib/media/catalog';
import { MediaValidationError } from '@/lib/media/errors';
import { USER_TIERS, type UserTier } from '@/lib/types';
import {
  adminActorOf,
  readAdminBody,
  readOptionalBoolean,
  requireCapabilityId,
  withMediaAdmin,
} from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface GrantsRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * The tiers a body names, with their verdicts. A key outside the tier ladder is an error and
 * so is an empty body: a typo (`premum`) that silently changed nothing would look saved.
 */
function readTierVerdicts(body: Record<string, unknown>): Array<[UserTier, boolean]> {
  const tiers: readonly string[] = USER_TIERS;
  const unknownKeys = Object.keys(body).filter((key) => !tiers.includes(key));
  if (unknownKeys.length > 0) {
    throw new MediaValidationError(
      `unknown tier: ${unknownKeys.join(', ')}; expected ${USER_TIERS.join(', ')}`,
      'invalid_request',
      unknownKeys[0],
    );
  }
  const verdicts: Array<[UserTier, boolean]> = [];
  for (const tier of USER_TIERS) {
    const allowed = readOptionalBoolean(body, tier);
    if (allowed !== undefined) verdicts.push([tier, allowed]);
  }
  if (verdicts.length === 0) {
    throw new MediaValidationError('name at least one tier to change', 'invalid_request');
  }
  return verdicts;
}

/**
 * The tier matrix of one capability. A tier with no stored verdict is allowed (default open,
 * the same rule as the model grants).
 *
 * @returns `200 {data: {basic, standard, premium}}`; `404` for an unknown capability.
 */
export async function GET(request: Request, context: GrantsRouteContext): Promise<Response> {
  return withMediaAdmin(request, async () => {
    const id = requireCapabilityId((await context.params).id);
    return ok(listCapabilityGrants()[id]);
  });
}

/**
 * Allow or deny tiers for one capability.
 *
 * Body: `{basic?: boolean, standard?: boolean, premium?: boolean}`; tiers left out keep their
 * verdict. Every value is checked before the first one is written.
 *
 * @returns `200 {data: {basic, standard, premium}}` as stored afterwards; `404` for an
 *   unknown capability; `400` for an unknown tier, a non-boolean verdict or an empty body.
 */
export async function PUT(request: Request, context: GrantsRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const id = requireCapabilityId((await context.params).id);
    const verdicts = readTierVerdicts(await readAdminBody(incoming));
    const actor = adminActorOf(auth);
    for (const [tier, allowed] of verdicts) setCapabilityGrant(id, tier, allowed, actor);
    return ok(listCapabilityGrants()[id]);
  });
}
