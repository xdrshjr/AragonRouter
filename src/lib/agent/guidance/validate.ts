import { validationError, AgentError } from '@/lib/agent/errors';
import { GUIDANCE_LIMITS } from '@/lib/agent/limits';
import { policyKey } from '@/lib/agent/policy-repo';
import { screenSecrets } from '@/lib/agent/secrets';
import { guidanceFingerprint, normalizeTags, singleLine } from '@/lib/agent/text';
import type { AgentTier } from '@/lib/agent/types';

export const GUIDANCE_TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'] as const;

/** What an administrator may supply; every field but `title` and `body` is optional. */
export interface GuidanceInput {
  title?: unknown;
  body?: unknown;
  tags?: unknown;
  models?: unknown;
  tiers?: unknown;
  always?: unknown;
  enabled?: unknown;
}

/** Validated, normalised content ready to be stored (also used by import and adoption). */
export interface CleanGuidance {
  title: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  always: boolean;
  enabled: boolean;
  fingerprint: string;
}

function readTitle(value: unknown): string {
  if (typeof value !== 'string') throw validationError('title', 'title must be a string');
  const title = singleLine(value);
  if (title.length === 0) throw validationError('title', 'title is required');
  if (title.length > GUIDANCE_LIMITS.titleMax) {
    throw validationError('title', `title must be at most ${GUIDANCE_LIMITS.titleMax} characters`);
  }
  return title;
}

function readBodyText(value: unknown): string {
  if (typeof value !== 'string') throw validationError('body', 'body must be a string');
  const body = value.replace(/\r\n/g, '\n').trim();
  if (body.length === 0) throw validationError('body', 'body is required');
  if (body.length > GUIDANCE_LIMITS.bodyMax) {
    throw validationError('body', `body must be at most ${GUIDANCE_LIMITS.bodyMax} characters`);
  }
  return body;
}

function readTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
    throw validationError('tags', 'tags must be an array of strings');
  }
  return normalizeTags(value as string[], GUIDANCE_LIMITS.tagsMax, GUIDANCE_LIMITS.tagMax);
}

function readModels(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  const valid = Array.isArray(value) && value.every((entry) => typeof entry === 'string');
  if (!valid) throw validationError('models', 'models must be an array of model names or null');
  const keys = [...new Set((value as string[]).map(policyKey).filter((key) => key.length > 0))];
  if (keys.length > GUIDANCE_LIMITS.modelsMax) {
    throw validationError('models', `models can list at most ${GUIDANCE_LIMITS.modelsMax} entries`);
  }
  if (keys.some((key) => key.length > GUIDANCE_LIMITS.modelMax)) {
    throw validationError('models', `a model name is longer than ${GUIDANCE_LIMITS.modelMax} characters`);
  }
  return keys.length === 0 ? null : keys;
}

function readTiers(value: unknown): AgentTier[] | null {
  if (value === undefined || value === null) return null;
  const allowed = Array.isArray(value) && value.every((tier) => GUIDANCE_TIERS.includes(tier as AgentTier));
  if (!allowed) throw validationError('tiers', 'tiers must be a subset of basic, standard, premium');
  const unique = GUIDANCE_TIERS.filter((tier) => (value as string[]).includes(tier));
  return unique.length === 0 || unique.length === GUIDANCE_TIERS.length ? null : unique;
}

function readFlag(value: unknown, path: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw validationError(path, `${path} must be true or false`);
  return value;
}

/** The text that is refused when it looks like a credential: the fields name, never the match. */
function assertNoSecret(clean: Pick<CleanGuidance, 'title' | 'body' | 'tags'>): void {
  const hit = screenSecrets({ title: clean.title, body: clean.body, tags: clean.tags.join(' ') });
  if (!hit) return;
  const path = hit === 'tags' ? 'tags' : hit;
  throw new AgentError('AGENT_SECRET_DETECTED', 'the text looks like a secret and was not saved', { path });
}

/**
 * Validate one guidance entry. Shared by create, update, import and adoption, so all four paths
 * apply exactly the same limits and the same secret screening (spec P3-5.2, I3-INV-7).
 * `enabledDefault` is `true` for a direct create and `false` for import and adoption.
 */
export function validateGuidanceInput(input: GuidanceInput, enabledDefault = true): CleanGuidance {
  const title = readTitle(input.title);
  const body = readBodyText(input.body);
  const tags = readTags(input.tags);
  assertNoSecret({ title, body, tags });
  return {
    title,
    body,
    tags,
    models: readModels(input.models),
    tiers: readTiers(input.tiers),
    always: readFlag(input.always, 'always', false),
    enabled: readFlag(input.enabled, 'enabled', enabledDefault),
    fingerprint: guidanceFingerprint(title, body),
  };
}
