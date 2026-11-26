import { ok } from '@/lib/api-helpers';
import { validationError } from '@/lib/agent/errors';
import { readBody, withAgentMember } from '@/lib/agent/http';
import { prefsDto } from '@/lib/agent/member-service';
import { isLearningMode, patchPrefs, type PrefsPatch } from '@/lib/agent/prefs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BOOLEANS = [
  'enabled',
  'reflection',
  'geneUse',
  'memoryUse',
  'explicitCommands',
  'capabilityHints',
  'skillUse',
  'graphUse',
] as const;

function readPatch(body: Record<string, unknown>): PrefsPatch {
  if ('disabledByAdmin' in body || 'disabledReason' in body) {
    throw validationError('disabledByAdmin', 'this field is read-only');
  }
  const patch: PrefsPatch = {};
  for (const name of BOOLEANS) {
    const value = body[name];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') throw validationError(name, `${name} must be a boolean`);
    patch[name] = value;
  }
  for (const name of ['geneLearning', 'memoryLearning'] as const) {
    const value = body[name];
    if (value === undefined) continue;
    if (value !== null && !isLearningMode(value)) {
      throw validationError(name, `${name} must be off, suggest, auto or null`);
    }
    patch[name] = value;
  }
  if (body.onboard !== undefined) {
    if (typeof body.onboard !== 'boolean') throw validationError('onboard', 'onboard must be a boolean');
    patch.onboard = body.onboard;
  }
  return patch;
}

/** The member's switches, the effective learning modes and what the privacy card must show. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (_incoming, auth) => ok(prefsDto(auth.user.id)));
}

/**
 * Change any subset of the switches. Writing a learning mode, or `{ "onboard": true }`, marks
 * the member as onboarded: until then the router never learns from their conversations.
 */
export async function PATCH(request: Request): Promise<Response> {
  return withAgentMember(request, async (incoming, auth) => {
    patchPrefs(auth.user.id, readPatch(await readBody(incoming)));
    return ok(prefsDto(auth.user.id));
  });
}
