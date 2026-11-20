import { ok } from '@/lib/api-helpers';
import { writeAudit } from '@/lib/agent/audit';
import { validationError } from '@/lib/agent/errors';
import { readBody, withAgentAdmin } from '@/lib/agent/http';
import { readTierMatrix, setTierGrant } from '@/lib/agent/policy-repo';
import { AGENT_FEATURES, type AgentFeature, type AgentTier } from '@/lib/agent/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'];

/** The feature x tier matrix; a missing row reads as allowed. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => ok({ matrix: readTierMatrix() }));
}

/** Set one cell of the matrix. */
export async function PUT(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const feature = body.feature as AgentFeature;
    const tier = body.tier as AgentTier;
    if (!AGENT_FEATURES.includes(feature)) throw validationError('feature', 'unknown feature');
    if (!TIERS.includes(tier)) throw validationError('tier', 'unknown tier');
    if (typeof body.allowed !== 'boolean') throw validationError('allowed', 'allowed must be a boolean');
    const matrix = setTierGrant(feature, tier, body.allowed);
    writeAudit(auth.user.id, 'tier_update', null, `${feature}/${tier}=${body.allowed}`);
    return ok({ matrix });
  });
}
