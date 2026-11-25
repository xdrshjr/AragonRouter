/**
 * The one selection routine behind the live path and the administrator's dry-run (spec SK §5.7):
 * they cannot disagree because there is only this one.
 *
 * Candidates: every published+enabled platform row, plus the caller's own published+enabled
 * rows. `pinned` only wins a place - it does not exempt a skill from the scope filters, from
 * `retrieveTopK` or from the budget - and `x-aragon-skills` slugs only sort first.
 */
import type { AgentConfig } from '@/lib/agent/config';
import { buildQuery } from '@/lib/agent/gene/search';
import { rankDocs } from '@/lib/agent/gene/rank';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { policyKey } from '@/lib/agent/policy-repo';
import { unitsOf } from '@/lib/agent/text';
import { execute } from '@/lib/db';
import { bumpFetched } from '@/lib/agent/skills/repository';
import { loadDocsFor, loadPlatformDocs, loadUserDocs, type SkillDoc } from '@/lib/agent/skills/cache';
import { renderSkillCards, moreLineFor, whenOf } from '@/lib/agent/skills/render';
import { AGENT_SKILL_HEADER, isValidSkillSlug } from '@/lib/agent/skills/limits';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import type {
  ExcludedSkill,
  SkillCandidate,
  SkillExcludedReason,
  SkillExplanation,
  SkillPick,
  SkillScope,
} from '@/lib/agent/skills/types';

/** Parsed `x-aragon-skills`: `off`, an empty list, or up to three slug promotions. */
export interface SkillHeader {
  off: boolean;
  slugs: string[];
}

/**
 * Header parsing order matters (spec SK P2-4): `off` is judged first because it also looks
 * like a slug; then split, trim, lowercase, drop invalid, de-duplicate, cap at three.
 */
export function parseSkillHeader(raw: string | null | undefined): SkillHeader {
  const value = (raw ?? '').trim();
  if (value.length === 0) return { off: false, slugs: [] };
  if (value.toLowerCase() === 'off') return { off: true, slugs: [] };
  const slugs: string[] = [];
  for (const part of value.split(',')) {
    const slug = part.trim().toLowerCase();
    if (!isValidSkillSlug(slug) || slugs.includes(slug)) continue;
    slugs.push(slug);
    if (slugs.length >= 3) break;
  }
  return { off: false, slugs };
}

export function readSkillHeader(request: Request): SkillHeader {
  return parseSkillHeader(request.headers.get(AGENT_SKILL_HEADER));
}

export function scopeOfAgentPlan(plan: AgentPlan): SkillScope {
  return { ownerUserId: plan.userId, modelKey: plan.modelKey, tier: plan.tier, isAdmin: plan.isAdmin, keyId: plan.keyId };
}

function exclusionOf(doc: SkillDoc, scope: SkillScope): SkillExcludedReason | null {
  const skill = doc.item;
  if (!skill.enabled) return 'disabled';
  if (skill.status !== 'published') return 'status';
  if (skill.scope === 'user' && skill.ownerUserId !== scope.ownerUserId) return 'owner';
  if (skill.models !== null && !skill.models.includes(policyKey(scope.modelKey))) return 'model';
  // Administrators bypass the tier matrix everywhere else, so they bypass it here too.
  if (!scope.isAdmin && skill.tiers !== null && !skill.tiers.includes(scope.tier)) return 'tier';
  return null;
}

function candidateOf(doc: SkillDoc, score: number, origin: string | null): SkillCandidate {
  const skill = doc.item;
  const cards = renderSkillCards({
    slug: skill.slug,
    name: skill.name,
    version: skill.revision,
    whenToUse: skill.whenToUse,
    description: skill.description,
    body: skill.body,
    more: moreLineFor(skill.slug, origin),
  });
  return {
    id: skill.id,
    slug: skill.slug,
    name: skill.name,
    when: whenOf(skill),
    full: cards.full,
    compact: cards.compact,
    score,
    pinned: skill.pinned,
    version: skill.revision,
    units: { full: unitsOf(cards.full), compact: unitsOf(cards.compact) },
  };
}

function excludedOf(doc: SkillDoc, reason: SkillExcludedReason): ExcludedSkill {
  const skill = doc.item;
  return { id: skill.id, slug: skill.slug, name: skill.name, reason };
}

interface Classified {
  picks: SkillDoc[];
  scores: Map<string, number>;
  excluded: ExcludedSkill[];
}

/**
 * Filter, then order: promoted slugs first, then `pinned`, then relevance. `topK` is a hard
 * card ceiling - a fourth pinned skill simply does not ride along (spec SK P2-3).
 */
function classify(
  docs: readonly SkillDoc[],
  scope: SkillScope,
  conv: NeutralConversation,
  config: AgentConfig,
  promoted: readonly string[] = [],
): Classified {
  const topK = config.skill.retrieveTopK;
  const excluded: ExcludedSkill[] = [];
  const usable: SkillDoc[] = [];
  for (const doc of docs) {
    const reason = exclusionOf(doc, scope);
    if (reason) excluded.push(excludedOf(doc, reason));
    else usable.push(doc);
  }
  const promotedDocs = promoted
    .map((slug) => usable.find((doc) => doc.item.slug === slug))
    .filter((doc): doc is SkillDoc => doc !== undefined);
  const pinnedDocs = usable.filter((doc) => doc.item.pinned && !promotedDocs.includes(doc));
  const rest = usable.filter((doc) => !doc.item.pinned && !promotedDocs.includes(doc));
  const slotsLeft = Math.max(0, topK - promotedDocs.length - pinnedDocs.length);
  const scores = new Map<string, number>();
  if (slotsLeft > 0 && rest.length > 0) {
    const ranked = rankDocs(rest, buildQuery(conv), {
      keyId: scope.keyId,
      topK: slotsLeft,
      budgetMs: AGENT_LIMITS.searchBudgetMs,
    });
    for (const hit of ranked.hits) {
      if (hit.score <= 0) continue;
      scores.set(hit.item.id, hit.score);
    }
  }
  for (const doc of rest) {
    if (!scores.has(doc.item.id)) excluded.push(excludedOf(doc, 'not_relevant'));
  }
  const relevant = rest
    .filter((doc) => scores.has(doc.item.id))
    .sort((a, b) => (scores.get(b.item.id) ?? 0) - (scores.get(a.item.id) ?? 0));
  const picks = [...promotedDocs, ...pinnedDocs, ...relevant].slice(0, Math.max(0, topK));
  return { picks, scores, excluded };
}

export interface SelectOptions {
  promoted?: readonly string[];
  origin?: string | null;
}

/** Cards to hand to the budget, in placement order (spec SK §5.7). */
export function selectSkillCandidates(
  scope: SkillScope,
  conv: NeutralConversation,
  config: AgentConfig,
  options: SelectOptions = {},
): SkillCandidate[] {
  if (!config.skill.enabled || config.skill.retrieveTopK <= 0) return [];
  const docs = loadDocsFor(scope.ownerUserId);
  const classified = classify(docs, scope, conv, config, options.promoted ?? []);
  return classified.picks.map((doc) => {
    const score = classified.scores.get(doc.item.id) ?? 1;
    return candidateOf(doc, score, options.origin ?? null);
  });
}

/** Same decision as {@link selectSkillCandidates} over the given docs, with the reasons. */
export function explainSkills(
  docs: readonly SkillDoc[],
  scope: SkillScope,
  conv: NeutralConversation,
  config: AgentConfig,
  options: SelectOptions = {},
): SkillExplanation {
  const classified = classify(docs, scope, conv, config, options.promoted ?? []);
  const picks: SkillPick[] = classified.picks.map((doc) => {
    const candidate = candidateOf(doc, classified.scores.get(doc.item.id) ?? 1, options.origin ?? null);
    return {
      id: candidate.id,
      slug: candidate.slug,
      name: candidate.name,
      when: candidate.when,
      full: candidate.full,
      compact: candidate.compact,
      score: candidate.score,
      pinned: candidate.pinned,
    };
  });
  return { picks, excluded: classified.excluded };
}

/** The administrator's "why not" view: the platform library plus one owner's rows. */
export function loadDocsForDryRun(ownerUserId: string | null): SkillDoc[] {
  if (ownerUserId === null) return loadPlatformDocs();
  return [...loadPlatformDocs(), ...loadUserDocs(ownerUserId)];
}

/** One buffered aggregate increment (spec SK §6, `skill_usage_daily`). */
export interface SkillDailyDelta {
  day: string;
  skillId: string;
  source: string;
  hints: number;
  fetched: number;
  unmet: number;
}

/** Atomic upsert of one aggregate row; the caller buffers it (bookkeeping). */
export function upsertSkillDaily(delta: SkillDailyDelta): void {
  execute(
    `INSERT INTO skill_usage_daily (day, skill_id, source, hints, fetched, unmet)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (day, skill_id, source) DO UPDATE SET
       hints = hints + excluded.hints,
       fetched = fetched + excluded.fetched,
       unmet = unmet + excluded.unmet`,
    [delta.day, delta.skillId, delta.source, delta.hints, delta.fetched, delta.unmet],
  );
}

/**
 * The `skill_usage_daily.source` of a rollup row (spec E §7.3). The column has no CHECK, so
 * this is a pure semantic increment: the three existing writers (`card`, `budget`, `fetch`)
 * are untouched and their rows carry `escalated = continued = 0`.
 */
export const SKILL_OUTCOME_SOURCE = 'outcome';

/**
 * One `source = 'outcome'` row of the rollup: a day, a skill, and the two attributed counts.
 *
 * Declared here rather than in `outcomes.ts` because this module is the one that writes the
 * row: the other direction would make `select ↔ outcomes` a cycle, and the graph test in
 * `tests/ui/pages.test.ts` refuses one even when the edge is type-only.
 */
export interface SkillOutcomeDelta {
  day: string;
  skillId: string;
  escalated: number;
  continued: number;
}

/**
 * Set (not add) one outcome row.
 *
 * The rollup zeroes its window first and then writes the totals, so this is `DO UPDATE SET`
 * rather than the `+ excluded.x` accumulation {@link upsertSkillDaily} uses: running it twice
 * must produce the same numbers (spec E §4.1.3, AC-E-03).
 */
export function upsertSkillOutcomeDaily(delta: SkillOutcomeDelta): void {
  execute(
    `INSERT INTO skill_usage_daily (day, skill_id, source, hints, fetched, unmet, escalated, continued)
     VALUES (?, ?, ?, 0, 0, 0, ?, ?)
     ON CONFLICT (day, skill_id, source) DO UPDATE SET
       escalated = excluded.escalated,
       continued = excluded.continued`,
    [delta.day, delta.skillId, SKILL_OUTCOME_SOURCE, delta.escalated, delta.continued],
  );
}

export function utcDayOf(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** `skill_usage_daily.fetched` (the L2 counter) plus the row's own total. */
export function recordSkillFetched(skillId: string, now: number = Date.now()): void {
  upsertSkillDaily({ day: utcDayOf(now), skillId, source: 'fetch', hints: 0, fetched: 1, unmet: 0 });
  bumpFetched(skillId);
}
