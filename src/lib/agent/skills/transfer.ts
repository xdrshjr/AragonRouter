/**
 * Export / import bundle of skills (spec SK 7.2, 8.1). `format` names the artefact so a
 * wrong file is refused instead of half-imported, and every imported row lands as a
 * `draft`: an import never publishes anything by itself.
 */
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { SkillError } from '@/lib/agent/skills/errors';
import { validateSkillInput } from '@/lib/agent/skills/validate';
import { findBySlug, insertSkill, listSkills } from '@/lib/agent/skills/repository';
import { writeRevision } from '@/lib/agent/skills/revisions';
import { invalidateForSkill } from '@/lib/agent/skills/cache';
import type { Skill } from '@/lib/agent/skills/types';

export const SKILL_PACK_FORMAT = 'aragon-skill';
export const SKILL_PACK_VERSION = 1;

export interface SkillPackEntry {
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  license: string | null;
  tags: string[];
  models: string[] | null;
  tiers: string[] | null;
}

export interface SkillPack {
  format: typeof SKILL_PACK_FORMAT;
  version: number;
  exportedAt: number;
  skills: SkillPackEntry[];
}

function entryOf(skill: Skill): SkillPackEntry {
  return {
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    body: skill.body,
    license: skill.license,
    tags: skill.tags,
    models: skill.models,
    tiers: skill.tiers,
  };
}

/** Every published row of one library, or just the ids asked for. */
export function exportSkillPack(
  ownerUserId: string | null,
  ids: readonly string[] = [],
  now: number = Date.now(),
): SkillPack {
  const { rows } = listSkills(ownerUserId, { limit: 100 });
  const wanted = ids.length > 0 ? new Set(ids) : null;
  const chosen = wanted === null ? rows : rows.filter((skill) => wanted.has(skill.id));
  return {
    format: SKILL_PACK_FORMAT,
    version: SKILL_PACK_VERSION,
    exportedAt: now,
    skills: chosen.map(entryOf),
  };
}

export type SkillImportRejection = 'invalid' | 'secret' | 'tag' | 'conflict' | 'cap';

export interface SkillImportOutcome {
  created: string[];
  skipped: { slug: string; reason: SkillImportRejection }[];
}

function readEntries(pack: unknown): unknown[] {
  if (typeof pack !== 'object' || pack === null) return [];
  const record = pack as Record<string, unknown>;
  if (record.format !== SKILL_PACK_FORMAT) return [];
  if (!Array.isArray(record.skills)) return [];
  return record.skills.slice(0, SKILL_LIMITS.importPackItemsMax);
}

/**
 * Validate and insert every entry as a draft. One bad entry never aborts the batch: it is
 * reported and the rest still land.
 */
export function importSkillPack(
  ownerUserId: string | null,
  actorId: string,
  pack: unknown,
  now: number = Date.now(),
): SkillImportOutcome {
  const outcome: SkillImportOutcome = { created: [], skipped: [] };
  const entries = readEntries(pack);
  if (entries.length === 0) {
    outcome.skipped.push({ slug: '', reason: 'invalid' });
    return outcome;
  }
  for (const entry of entries) {
    const row = entry as Record<string, unknown>;
    const slug = typeof row.slug === 'string' ? row.slug : '';
    const inserted = insertOne(ownerUserId, actorId, row, slug, now);
    if (inserted.ok) outcome.created.push(inserted.slug);
    else outcome.skipped.push({ slug, reason: inserted.reason });
  }
  return outcome;
}

function insertOne(
  ownerUserId: string | null,
  actorId: string,
  row: Record<string, unknown>,
  slug: string,
  now: number,
): { ok: true; slug: string } | { ok: false; reason: SkillImportRejection } {
  try {
    const clean = validateSkillInput(
      {
        slug,
        name: typeof row.name === 'string' ? row.name : slug,
        description: typeof row.description === 'string' ? row.description : '',
        whenToUse: typeof row.whenToUse === 'string' ? row.whenToUse : '',
        body: typeof row.body === 'string' ? row.body : '',
        license: typeof row.license === 'string' ? row.license : null,
        tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        models: Array.isArray(row.models) ? row.models.filter((m): m is string => typeof m === 'string') : null,
        tiers: Array.isArray(row.tiers)
          ? row.tiers.filter((t): t is 'basic' | 'standard' | 'premium' =>
              t === 'basic' || t === 'standard' || t === 'premium',
            )
          : null,
        source: 'bundle',
      },
      undefined,
    );
    if (findBySlug(ownerUserId, clean.slug)) return { ok: false, reason: 'conflict' };
    const created = insertSkill(ownerUserId, actorId, clean);
    writeRevision(created, 'import', 'imported from a bundle', now);
    invalidateForSkill(created);
    return { ok: true, slug: created.slug };
  } catch (error) {
    // Only a domain refusal becomes a per-entry rejection. A TypeError or a constraint violation
    // is our bug: reporting it as "invalid entry" would hide the cause (CLAUDE.md §5).
    if (!(error instanceof SkillError)) throw error;
    return { ok: false, reason: classify(error) };
  }
}

function classify(error: unknown): SkillImportRejection {
  const code = (error as { code?: string }).code;
  if (code === 'SKILL_SECRET_DETECTED') return 'secret';
  if (code === 'SKILL_TAG_REJECTED') return 'tag';
  if (code === 'SKILL_LIMIT_REACHED') return 'cap';
  if (code === 'SKILL_CONFLICT') return 'conflict';
  return 'invalid';
}
