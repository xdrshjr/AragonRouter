import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import { dryRun, type DryRunInput } from '@/lib/agent/skills/service';
import type { AgentTier } from '@/lib/agent/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIERS = ['basic', 'standard', 'premium'] as const;

const MODEL_KEY_MAX = 200;
const SENTENCE_MAX = 4000;
const USER_ID_MAX = 64;

function readTier(value: unknown): AgentTier {
  if (typeof value === 'string' && (TIERS as readonly string[]).includes(value)) return value as AgentTier;
  throw new SkillError('SKILL_VALIDATION', `tier must be one of ${TIERS.join(', ')}`, { field: 'tier' });
}

function readText(value: unknown, field: string, maxChars: number): string {
  if (typeof value !== 'string') {
    throw new SkillError('SKILL_VALIDATION', `${field} must be text`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new SkillError('SKILL_VALIDATION', `${field} must not be empty`, { field });
  }
  if (trimmed.length > maxChars) {
    throw new SkillError('SKILL_VALIDATION', `${field} is limited to ${maxChars} characters`, { field });
  }
  return trimmed;
}

/** `ownerUserId` is optional: without it the run sees the platform library only. */
function readOwner(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return readText(value, 'ownerUserId', USER_ID_MAX);
}

function readInput(body: Record<string, unknown>): DryRunInput {
  return {
    modelKey: readText(body.modelKey, 'modelKey', MODEL_KEY_MAX),
    tier: readTier(body.tier),
    sentence: readText(body.sentence, 'sentence', SENTENCE_MAX),
    ownerUserId: readOwner(body.ownerUserId),
  };
}

/** "What would ride along": the same selection function the live path uses, nothing forwarded. */
export async function POST(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming) => ok(dryRun(readInput(await readSkillBody(incoming)))));
}
