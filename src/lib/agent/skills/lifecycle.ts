/**
 * The two things a skill's life needs beyond create/update/publish (spec E §4.2.3, §4.5):
 * dismissing the review flag, and turning one of the member's own skill genes into a draft.
 *
 * They live here rather than in `service.ts` for one measured reason: that file is already near
 * 1000 lines and the project's rule is one file per 1000 (`CLAUDE.md` §二, enforced by
 * `readme-contract.test.ts`). Both functions need `service.ts`'s DTO assembly, which they reach
 * through its public readers (`getMemberSkill` / `getAdminSkill`) - so the import direction is
 * one-way and no cycle appears.
 */
import {
  adminFeedbackTarget,
  clearSkillReviewFlag,
} from '@/lib/agent/skills/feedback';
import { getGene, setGenePromotedSkill } from '@/lib/agent/gene/repository';
import {
  findByFingerprint,
  findBySlug,
  getSkill,
  insertSkill,
  insertSkillEvent,
} from '@/lib/agent/skills/repository';
import { invalidateForSkill } from '@/lib/agent/skills/cache';
import { slugFromName } from '@/lib/agent/skills/limits';
import { validateSkillInput } from '@/lib/agent/skills/validate';
import { writeRevision } from '@/lib/agent/skills/revisions';
import { getAdminSkill, getMemberSkill, type SkillActor } from '@/lib/agent/skills/service';
import { skillConflictError, skillNotFoundError, skillValidationError } from '@/lib/agent/skills/errors';
import type { Skill, SkillInput } from '@/lib/agent/skills/types';
import type { SkillAdminDetailDto, SkillDetailDto } from '@/lib/agent/skills/dto';

/* ---- the manual exit of the review flag (spec E R-03) ------------------------------- */

/** "I looked at this": clears the flag on the member's own row. Idempotent by construction. */
export function clearMemberSkillFlag(actor: SkillActor, id: string): SkillDetailDto {
  const skill = getSkill(actor.userId, id);
  if (!skill) throw skillNotFoundError();
  clearSkillReviewFlag(skill, actor);
  return getMemberSkill(actor, id);
}

/** The same verb on the administrator surface, where any scope is reachable. */
export function clearAdminSkillFlag(actor: SkillActor, id: string): SkillAdminDetailDto {
  clearSkillReviewFlag(adminFeedbackTarget(id), actor);
  return getAdminSkill(actor, id);
}

/* ---- promote a learned gene into a skill draft (spec E §4.5) ------------------------ */

export interface PromoteResult {
  skill: SkillDetailDto;
  /** False when this gene was promoted before and the skill still exists (the idempotent case). */
  created: boolean;
}

/**
 * Turn one of the member's own `type = 'skill'` genes into a draft skill.
 *
 * The gene body is model-written, so this is a **safety boundary**, not a copy: everything goes
 * through `validateSkillInput`, which rejects envelope tags and anything credential-shaped. The
 * lengths line up by construction - a skill gene is capped at 60/100/100/4000 characters where a
 * skill takes 80/300/300/20000 - so nothing is truncated here.
 *
 * @throws SkillError `SKILL_VALIDATION` for a missing / foreign / non-skill gene, `SKILL_CONFLICT`
 *   when the gene has not been accepted yet or its slug or content already exists in the
 *   library, `SKILL_LIMIT_REACHED` when the personal quota is full (asserted by `insertSkill`)
 */
export function promoteGeneToSkill(actor: SkillActor, geneId: string): PromoteResult {
  const gene = getGene(actor.userId, geneId);
  // 400 rather than 404 on purpose: the id came from a request body, so "you wrote a bad id" is
  // the honest answer. The gene surface owns 404 because there the id is part of the URL
  // (spec E R-17 - a deliberate divergence, not an oversight).
  if (!gene) throw skillValidationError('geneId', 'gene not found');
  if (gene.type !== 'skill') {
    throw skillValidationError('geneId', 'only a skill gene has the step skeleton a card needs');
  }
  if (gene.status !== 'published') {
    throw skillConflictError('accept the gene into your library before promoting it');
  }
  if (gene.promotedSkillId !== null) {
    const existing = getSkill(actor.userId, gene.promotedSkillId);
    // Idempotent: a second click answers the same skill. A deleted target degrades to a create,
    // exactly like an import refresh whose skill was removed (spec E §4.5.2-4).
    if (existing) return { skill: getMemberSkill(actor, existing.id), created: false };
  }

  const clean = validateSkillInput(promoteInputOf(gene));
  const clash = clashOf(actor.userId, clean.slug, clean.fingerprint);
  if (clash !== null) {
    throw skillConflictError(`"${clash.slug}" is already in your library`, {
      existingId: clash.id,
      slug: clash.slug,
    });
  }

  const created = insertSkill(actor.userId, actor.userId, clean);
  writeRevision(created, 'owner', 'initial version');
  setGenePromotedSkill(actor.userId, gene.id, created.id);
  insertSkillEvent({
    skillId: created.id,
    slug: created.slug,
    scope: created.scope,
    kind: 'promoted',
    status: 'promoted',
    actorUserId: actor.userId,
    actorRole: actor.isAdmin ? 'admin' : 'member',
    detail: JSON.stringify({ geneId: gene.id, geneRevision: gene.revision }),
  });
  invalidateForSkill(created);
  return { skill: getMemberSkill(actor, created.id), created: true };
}

/** `source: 'manual'` on purpose: `platform_skills.source` has a closed CHECK (spec E C-2). */
function promoteInputOf(gene: {
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
}): SkillInput {
  const slug = slugFromName(gene.name);
  return {
    slug: slug.length >= 2 ? slug : undefined,
    name: gene.name,
    description: gene.purpose,
    whenToUse: gene.trigger,
    body: gene.body,
    tags: gene.tags,
    source: 'manual',
  };
}

/** Slug or content already in this library: the console offers "open it" for the first. */
function clashOf(ownerUserId: string, slug: string, fingerprint: string): Skill | null {
  return findBySlug(ownerUserId, slug) ?? findByFingerprint(ownerUserId, fingerprint);
}
