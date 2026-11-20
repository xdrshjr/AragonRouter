import type {
  Gene,
  GeneInput,
  GeneType,
  Memory,
  MemoryInput,
  MemoryLoad,
} from '@/components/console/agent/agent-types';
import {
  hasSkillSections,
  joinTags,
  parseTags,
  SKILL_TEMPLATE,
} from '@/components/console/agent/agent-view';

/** Field limits of the contract (spec 5.8.1 / 5.9); the server stays the authority. */
export const GENE_FORM_LIMITS = {
  nameMin: 3,
  nameMax: 60,
  purposeMax: 100,
  triggerMax: 100,
  knowledgeBodyMax: 2000,
  skillBodyMax: 4000,
  tagsMax: 8,
} as const;

export const MEMORY_FORM_LIMITS = {
  titleMax: 80,
  summaryMax: 160,
  bodyMax: 4000,
  tagsMax: 8,
  pinnedMax: 10,
} as const;

export interface GeneDraft {
  type: GeneType;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tagsText: string;
  /** `''` = all of the member's keys. */
  keyId: string;
  pinned: boolean;
}

export function emptyGeneDraft(): GeneDraft {
  return { type: 'knowledge', name: '', purpose: '', trigger: '', body: '', tagsText: '', keyId: '', pinned: false };
}

export function draftFromGene(gene: Gene): GeneDraft {
  return {
    type: gene.type,
    name: gene.name,
    purpose: gene.purpose,
    trigger: gene.trigger,
    body: gene.body,
    tagsText: joinTags(gene.tags),
    keyId: gene.scope.kind === 'key' ? (gene.scope.keyId ?? '') : '',
    pinned: gene.pinned,
  };
}

export function bodyLimit(type: GeneType): number {
  return type === 'skill' ? GENE_FORM_LIMITS.skillBodyMax : GENE_FORM_LIMITS.knowledgeBodyMax;
}

/** Switching to `skill` on an empty body prefills the required headings. */
export function changeGeneType(draft: GeneDraft, type: GeneType): GeneDraft {
  const body = type === 'skill' && draft.body.trim().length === 0 ? SKILL_TEMPLATE : draft.body;
  return { ...draft, type, body };
}

export function isGeneDraftValid(draft: GeneDraft): boolean {
  const name = draft.name.trim();
  if (name.length < GENE_FORM_LIMITS.nameMin || name.length > GENE_FORM_LIMITS.nameMax) return false;
  if (draft.purpose.length > GENE_FORM_LIMITS.purposeMax) return false;
  if (draft.trigger.length > GENE_FORM_LIMITS.triggerMax) return false;
  const body = draft.body.trim();
  if (body.length === 0 || draft.body.length > bodyLimit(draft.type)) return false;
  if (draft.type === 'skill' && !hasSkillSections(draft.body)) return false;
  return parseTags(draft.tagsText).length <= GENE_FORM_LIMITS.tagsMax;
}

export function geneDraftToInput(draft: GeneDraft): GeneInput {
  return {
    type: draft.type,
    name: draft.name.trim(),
    purpose: draft.purpose.trim(),
    trigger: draft.trigger.trim(),
    body: draft.body,
    tags: parseTags(draft.tagsText),
    scope: draft.keyId === '' ? { kind: 'user' } : { kind: 'key', keyId: draft.keyId },
    pinned: draft.pinned,
  };
}

export interface MemoryDraft {
  title: string;
  summary: string;
  body: string;
  tagsText: string;
  load: MemoryLoad;
  enabled: boolean;
  keyId: string;
}

export function emptyMemoryDraft(): MemoryDraft {
  return { title: '', summary: '', body: '', tagsText: '', load: 'auto', enabled: true, keyId: '' };
}

export function draftFromMemory(memory: Memory): MemoryDraft {
  return {
    title: memory.title,
    summary: memory.summaryDerived ? '' : memory.summary,
    body: memory.body,
    tagsText: joinTags(memory.tags),
    load: memory.load,
    enabled: memory.enabled,
    keyId: memory.scope.kind === 'key' ? (memory.scope.keyId ?? '') : '',
  };
}

export function isMemoryDraftValid(draft: MemoryDraft): boolean {
  const title = draft.title.trim();
  if (title.length === 0 || title.length > MEMORY_FORM_LIMITS.titleMax) return false;
  if (draft.summary.length > MEMORY_FORM_LIMITS.summaryMax) return false;
  const body = draft.body.trim();
  if (body.length === 0 || draft.body.length > MEMORY_FORM_LIMITS.bodyMax) return false;
  return parseTags(draft.tagsText).length <= MEMORY_FORM_LIMITS.tagsMax;
}

export function memoryDraftToInput(draft: MemoryDraft): MemoryInput {
  return {
    title: draft.title.trim(),
    summary: draft.summary.trim(),
    body: draft.body,
    tags: parseTags(draft.tagsText),
    load: draft.load,
    enabled: draft.enabled,
    scope: draft.keyId === '' ? { kind: 'user' } : { kind: 'key', keyId: draft.keyId },
  };
}
