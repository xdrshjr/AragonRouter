/**
 * The server shell of the readiness checklist (spec E §4.3.1).
 *
 * It has exactly two jobs: assemble the shared module's input from a stored `Skill` (including
 * the card units the renderer produces anyway), and turn the report into DTO fragments plus the
 * one-line evidence a publish writes into `skill_events`. It must never carry a rule of its own
 * - those live in `@/shared/skills/readiness`, so the editor and the server cannot disagree.
 */
import { unitsOf } from '@/lib/agent/text';
import { renderSkillCards } from '@/lib/agent/skills/render';
import type { Skill } from '@/lib/agent/skills/types';
import { readinessOf, type ReadinessReport } from '@/shared/skills/readiness';

export interface ReadinessLimits {
  /** `config.skill.bodyMaxUnits`: above it the full card is demoted, never delivered. */
  bodyMaxUnits: number;
  /** `SKILL_LIMITS.compactCardUnits`: the compact card's own ceiling. */
  compactCardUnits: number;
}

/** The checklist of one stored skill, computed from the same rendering the envelope uses. */
export function skillReadiness(skill: Skill, limits: ReadinessLimits): ReadinessReport {
  const cards = renderSkillCards({
    slug: skill.slug,
    name: skill.name,
    version: skill.revision,
    whenToUse: skill.whenToUse,
    description: skill.description,
    body: skill.body,
    more: null,
  });
  return skillReadinessOf(skill, limits, {
    full: unitsOf(cards.full),
    compact: unitsOf(cards.compact),
  });
}

/**
 * The same report over card units the caller already has.
 *
 * A list row renders both cards to fill its own `units` field, so re-rendering here would be a
 * second render per row (spec E §4.3.2-1). The rules are still the shared module's.
 */
export function skillReadinessOf(
  skill: Pick<Skill, 'name' | 'description' | 'whenToUse' | 'body' | 'tags' | 'models' | 'tiers'>,
  limits: ReadinessLimits,
  units: { full: number; compact: number },
): ReadinessReport {
  return readinessOf({
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    body: skill.body,
    tags: skill.tags,
    models: skill.models,
    tiers: skill.tiers,
    units,
    bodyMaxUnits: limits.bodyMaxUnits,
    compactCardUnits: limits.compactCardUnits,
  });
}

/**
 * The evidence written into `skill_events.detail` when a skill is published: the level and the
 * ids that failed. Publishing is not blocked - it is a human decision - but "this card went live
 * as weak" becomes answerable later (spec E §4.3.2, AC-E-16).
 */
export function readinessEvidence(report: ReadinessReport): string {
  const failed = report.checks.filter((check) => !check.ok).map((check) => check.id);
  return `readiness=${report.level}${failed.length > 0 ? ` failed=${failed.join(',')}` : ''}`;
}
