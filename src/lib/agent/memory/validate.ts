import { AgentError, validationError } from '@/lib/agent/errors';
import { MEMORY_LIMITS } from '@/lib/agent/limits';
import { screenSecrets } from '@/lib/agent/secrets';
import { clip, memoryFingerprint, normalizeTags, singleLine } from '@/lib/agent/text';
import type { LearnSignalKind, MemoryLoad, MemorySource, ScopeKind } from '@/lib/agent/types';

export interface MemoryInput {
  title: string;
  summary?: string;
  body: string;
  tags?: string[];
  load?: MemoryLoad;
  enabled?: boolean;
  scope?: { kind: ScopeKind; keyId?: string | null };
  source?: MemorySource;
  why?: string | null;
  signal?: LearnSignalKind | null;
}

export interface CleanMemory {
  title: string;
  summary: string;
  summaryDerived: boolean;
  body: string;
  tags: string[];
  load: MemoryLoad;
  enabled: boolean;
  scopeKind: ScopeKind;
  scopeKey: string | null;
  source: MemorySource;
  why: string | null;
  signal: LearnSignalKind | null;
  fingerprint: string;
}

const LOADS: readonly MemoryLoad[] = ['pinned', 'auto', 'manual'] as const;

/** First sentence (or first line) of the body, clipped: the derived summary. */
export function deriveSummary(body: string): string {
  const flat = singleLine(body);
  const sentence = /^(.+?[.!?。！？])(\s|$)/.exec(flat)?.[1] ?? flat;
  return clip(sentence, MEMORY_LIMITS.summaryMax);
}

function readTitle(value: unknown): string {
  if (typeof value !== 'string') throw validationError('title', 'title must be a string');
  const title = singleLine(value);
  if (title.length === 0) throw validationError('title', 'title is required');
  if (title.length > MEMORY_LIMITS.titleMax) {
    throw validationError('title', `title must be at most ${MEMORY_LIMITS.titleMax} characters`);
  }
  return title;
}

function readBody(value: unknown): string {
  if (typeof value !== 'string') throw validationError('body', 'body must be a string');
  const body = value.replace(/\r\n/g, '\n').trim();
  if (body.length === 0) throw validationError('body', 'body is required');
  if (body.length > MEMORY_LIMITS.bodyMax) {
    throw validationError('body', `body must be at most ${MEMORY_LIMITS.bodyMax} characters`);
  }
  return body;
}

function readTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
    throw validationError('tags', 'tags must be an array of strings');
  }
  return normalizeTags(value as string[], MEMORY_LIMITS.tagsMax, MEMORY_LIMITS.tagMax);
}

function readScope(scope: MemoryInput['scope']): Pick<CleanMemory, 'scopeKind' | 'scopeKey'> {
  if (!scope || scope.kind === 'user') return { scopeKind: 'user', scopeKey: null };
  if (scope.kind !== 'key') throw validationError('scope.kind', 'scope.kind must be user or key');
  if (typeof scope.keyId !== 'string' || scope.keyId.length === 0) {
    throw validationError('scope.keyId', 'a key scope needs scope.keyId');
  }
  return { scopeKind: 'key', scopeKey: scope.keyId };
}

function readSummary(raw: unknown, body: string): { summary: string; derived: boolean } {
  if (raw === undefined || raw === null || raw === '') return { summary: deriveSummary(body), derived: true };
  if (typeof raw !== 'string') throw validationError('summary', 'summary must be a string');
  const summary = singleLine(raw);
  if (summary.length > MEMORY_LIMITS.summaryMax) {
    throw validationError('summary', `summary must be at most ${MEMORY_LIMITS.summaryMax} characters`);
  }
  return { summary, derived: false };
}

/** Validate and normalise a memory. Throws {@link AgentError} on the first problem. */
export function cleanMemoryInput(input: MemoryInput): CleanMemory {
  const title = readTitle(input.title);
  const body = readBody(input.body);
  const tags = readTags(input.tags);
  const load = input.load ?? 'auto';
  if (!LOADS.includes(load)) throw validationError('load', 'load must be pinned, auto or manual');
  const { summary, derived } = readSummary(input.summary, body);
  const hit = screenSecrets({ title, summary, body, tags: tags.join(' ') });
  if (hit) {
    throw new AgentError('AGENT_SECRET_DETECTED', 'content looks like a secret and was not saved', {
      path: hit,
    });
  }
  return {
    title,
    summary,
    summaryDerived: derived,
    body,
    tags,
    load,
    enabled: input.enabled !== false,
    ...readScope(input.scope),
    source: input.source ?? 'user',
    why: input.why ? singleLine(input.why).slice(0, 200) : null,
    signal: input.signal ?? null,
    fingerprint: memoryFingerprint(body),
  };
}
