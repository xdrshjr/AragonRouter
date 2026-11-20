import { validationError, AgentError } from '@/lib/agent/errors';
import { GENE_LIMITS } from '@/lib/agent/limits';
import { screenSecrets } from '@/lib/agent/secrets';
import { geneFingerprint, normalizeTags, singleLine } from '@/lib/agent/text';
import type { GeneType, LearnSignalKind, ScopeKind } from '@/lib/agent/types';

/** What a caller may supply when creating a gene. */
export interface GeneInput {
  type: GeneType;
  name: string;
  purpose?: string;
  trigger?: string;
  body: string;
  tags?: string[];
  scope?: { kind: ScopeKind; keyId?: string | null };
  pinned?: boolean;
  why?: string | null;
  signal?: LearnSignalKind | null;
}

/** Fully validated, normalised content ready to be stored. */
export interface CleanGene {
  type: GeneType;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
  scopeKind: ScopeKind;
  scopeKey: string | null;
  pinned: boolean;
  why: string | null;
  signal: LearnSignalKind | null;
  fingerprint: string;
}

export const SKILL_HEADINGS: readonly string[] = ['Steps:', 'Done when:'] as const;

function requireText(value: unknown, path: string, min: number, max: number): string {
  if (typeof value !== 'string') throw validationError(path, `${path} must be a string`);
  const text = singleLine(value);
  if (text.length < min) throw validationError(path, `${path} must be at least ${min} characters`);
  if (text.length > max) throw validationError(path, `${path} must be at most ${max} characters`);
  return text;
}

function optionalLine(value: unknown, path: string, max: number): string {
  if (value === undefined || value === null || value === '') return '';
  return requireText(value, path, 0, max);
}

function readBody(type: GeneType, value: unknown): string {
  if (typeof value !== 'string') throw validationError('body', 'body must be a string');
  const body = value.replace(/\r\n/g, '\n').trim();
  const max = type === 'skill' ? GENE_LIMITS.skillBodyMax : GENE_LIMITS.knowledgeBodyMax;
  if (body.length === 0) throw validationError('body', 'body is required');
  if (body.length > max) throw validationError('body', `body must be at most ${max} characters`);
  if (type === 'skill') {
    for (const heading of SKILL_HEADINGS) {
      if (!body.includes(heading)) {
        throw validationError('body', `a skill body must contain the heading "${heading}"`);
      }
    }
  }
  return body;
}

function readTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
    throw validationError('tags', 'tags must be an array of strings');
  }
  return normalizeTags(value as string[], GENE_LIMITS.tagsMax, GENE_LIMITS.tagMax);
}

function readScope(scope: GeneInput['scope']): { scopeKind: ScopeKind; scopeKey: string | null } {
  if (!scope || scope.kind === 'user') return { scopeKind: 'user', scopeKey: null };
  if (scope.kind !== 'key') throw validationError('scope.kind', 'scope.kind must be user or key');
  if (typeof scope.keyId !== 'string' || scope.keyId.length === 0) {
    throw validationError('scope.keyId', 'a key scope needs scope.keyId');
  }
  return { scopeKind: 'key', scopeKey: scope.keyId };
}

/** Refuse content that looks like a secret; never echo the match. */
export function assertNoSecrets(fields: Record<string, string | null | undefined>): void {
  const hit = screenSecrets(fields);
  if (hit) {
    throw new AgentError('AGENT_SECRET_DETECTED', 'content looks like a secret and was not saved', {
      path: hit,
    });
  }
}

/** Validate and normalise a complete gene. Throws {@link AgentError} on the first problem. */
export function cleanGeneInput(input: GeneInput): CleanGene {
  if (input.type !== 'knowledge' && input.type !== 'skill') {
    throw validationError('type', 'type must be knowledge or skill');
  }
  const name = requireText(input.name, 'name', GENE_LIMITS.nameMin, GENE_LIMITS.nameMax);
  const purpose = optionalLine(input.purpose, 'purpose', GENE_LIMITS.purposeMax);
  const trigger = optionalLine(input.trigger, 'trigger', GENE_LIMITS.triggerMax);
  const body = readBody(input.type, input.body);
  const tags = readTags(input.tags);
  const why = input.why ? singleLine(input.why).slice(0, GENE_LIMITS.whyMax) : null;
  assertNoSecrets({ name, purpose, trigger, body, tags: tags.join(' '), why });
  return {
    type: input.type,
    name,
    purpose,
    trigger,
    body,
    tags,
    ...readScope(input.scope),
    pinned: input.pinned === true,
    why,
    signal: input.signal ?? null,
    fingerprint: geneFingerprint(name, trigger),
  };
}
