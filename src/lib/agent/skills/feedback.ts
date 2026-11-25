/**
 * Human verdicts on a skill (spec E §4.2).
 *
 * The vocabulary is the gene inbox's (`helped` / `misleading` / `not_applicable` / `outdated`),
 * the semantics are not: a platform skill serves everybody, so no verdict may take it offline.
 * The strongest automatic consequence is "flagged + un-pinned", and it is off by default
 * (`config.skill.autoFlag`).
 *
 * Two exits exist for the flag, and both are here rather than in a route: a content update
 * clears it (the complaint was about the old text) and `clearSkillReviewFlag` is the manual
 * dismissal. Without them the flag would be a one-way lock that blocks pinning forever
 * (spec E R-03).
 */
import { withTransaction } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { loadAgentConfig } from '@/lib/agent/config';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { skillLimitError, skillNotFoundError } from '@/lib/agent/skills/errors';
import { invalidateForSkill } from '@/lib/agent/skills/cache';
import {
  bumpSkillFeedback,
  clearNeedsReview,
  countFeedbackToday,
  flagSkillForReview,
  getSkill,
  getSkillAnyScope,
  insertSkillEvent,
} from '@/lib/agent/skills/repository';
import { isTierVisible } from '@/lib/agent/skills/visibility';
import type { KeyAccess } from '@/lib/model-catalog';
import type { Skill, SkillFeedbackKind } from '@/lib/agent/skills/types';

export interface SkillFeedbackActor {
  userId: string;
  isAdmin: boolean;
}

export interface SkillFeedbackResult {
  helped: number;
  misleading: number;
  /** Whether the skill is flagged *now* (`platform_skills.needs_review`). */
  flagged: boolean;
  /** True when this very call set the flag; a presentation detail, never on the wire. */
  justFlagged: boolean;
  /** True when flagging also dropped the pin (only then does the index cache change). */
  pinCleared: boolean;
}

export interface SkillFeedbackInput {
  verdict: SkillFeedbackKind;
  /** The session actor, or `null` on the client (`ar-` key) surface. */
  actor: SkillFeedbackActor | null;
  /** The `ar-` key id, or `null` on the session surfaces. */
  actorKeyId: string | null;
  note?: string;
  now?: number;
}

/** Who left a verdict, in the two shapes the rate limit and the event both understand. */
interface ActorKeys {
  keyId: string;
  userId: string;
}

function actorKeysOf(input: SkillFeedbackInput): ActorKeys {
  return {
    keyId: input.actorKeyId ?? '',
    userId: input.actor?.userId ?? '',
  };
}

function cleanNote(note: string | undefined): string {
  if (typeof note !== 'string') return '';
  return note.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** The rate limit's own error, so the route needs no mapping of its own. */
function assertFeedbackRate(skillId: string, keys: ActorKeys, now: number): void {
  const since = now - (now % 86_400_000);
  const count = countFeedbackToday(skillId, keys.keyId, keys.userId, since);
  if (count >= SKILL_LIMITS.feedbackPerDayPerActor) {
    // Deliberately per (skill, actor) per UTC day. `withTransaction` is synchronous and the
    // connection is single, so this read-then-write cannot interleave *in one process*; a second
    // writer process would be able to cross the limit (spec E R-15) - a limit, not an invariant.
    throw skillFeedbackLimitError(SKILL_LIMITS.feedbackPerDayPerActor);
  }
}

function skillFeedbackLimitError(limit: number) {
  return skillLimitError(`at most ${limit} verdicts per skill per day`, { limit });
}

/**
 * Should this verdict put the skill into "needs review"?
 *
 * Deliberately lenient: five `misleading` verdicts *and* more than twice the `helped` count, so
 * one annoyed key cannot flag a skill the whole platform uses. The gene-side threshold is 2
 * because a gene is one person's private note on probation (spec E §4.2.3).
 */
function shouldFlag(skill: Skill, helped: number, misleading: number): boolean {
  if (skill.needsReview) return false;
  if (misleading < SKILL_LIMITS.misleadingFlagAt) return false;
  return misleading > helped * SKILL_LIMITS.misleadingFlagRatio;
}

function eventOf(
  skill: Skill,
  input: SkillFeedbackInput,
  kind: string,
  detail: string,
  now: number,
): void {
  insertSkillEvent({
    at: now,
    skillId: skill.id,
    slug: skill.slug,
    scope: skill.scope,
    kind,
    status: input.verdict,
    actorUserId: input.actor?.userId ?? null,
    actorRole: input.actor === null ? 'key' : input.actor.isAdmin ? 'admin' : 'member',
    detail,
  });
}

/**
 * Apply one verdict.
 *
 * @param skill the row the caller resolved for its own surface (see the three `*Target`
 *   helpers below), so this function never has to know who is allowed to see what
 * @throws SkillError `SKILL_LIMIT_REACHED` when this actor already left the daily maximum
 */
export function applySkillFeedback(skill: Skill, input: SkillFeedbackInput): SkillFeedbackResult {
  const now = input.now ?? Date.now();
  const keys = actorKeysOf(input);
  const note = cleanNote(input.note);
  return withTransaction(() => {
    assertFeedbackRate(skill.id, keys, now);
    if (input.verdict === 'helped') bumpSkillFeedback(skill.id, 'helped_count');
    if (input.verdict === 'misleading') bumpSkillFeedback(skill.id, 'misleading_count');

    const current = getSkillAnyScope(skill.id);
    if (!current) throw skillNotFoundError();
    const helped = current.helpedCount;
    const misleading = current.misleadingCount;
    let justFlagged = false;
    let pinCleared = false;

    // `outdated` is a human judgment, so it is not behind the auto-flag switch...
    if (input.verdict === 'outdated' && !current.needsReview) {
      flagSkillForReview(current.id, { unpin: false });
      justFlagged = true;
    }
    // ...while the automatic consequence of a pile of `misleading` verdicts is (default off).
    if (input.verdict === 'misleading' && loadAgentConfig().skill.autoFlag) {
      if (shouldFlag(current, helped, misleading)) {
        flagSkillForReview(current.id, { unpin: true });
        justFlagged = true;
        pinCleared = current.pinned;
        eventOf(
          current,
          input,
          'flag',
          JSON.stringify({ helped, misleading, threshold: SKILL_LIMITS.misleadingFlagAt }),
          now,
        );
      }
    }

    eventOf(current, input, 'feedback', JSON.stringify({ verdict: input.verdict, ...keys, note }), now);
    const after = getSkillAnyScope(current.id);
    if (!after) throw skillNotFoundError();
    // Only dropping the pin changes what the selector sees: the cache sorts by `pinned DESC`
    // and expires on its own after 60s, and the selector never reads the counters (spec E R-10).
    if (pinCleared) invalidateForSkill(after);
    return {
      helped: after.helpedCount,
      misleading: after.misleadingCount,
      flagged: after.needsReview,
      justFlagged,
      pinCleared,
    };
  });
}

/**
 * Dismiss the review flag (spec E R-03, the manual exit).
 *
 * Idempotent: clearing an already-clear flag is a no-op that still answers the current detail,
 * because the caller's intent ("this has been looked at") is satisfied either way.
 */
export function clearSkillReviewFlag(skill: Skill, actor: SkillFeedbackActor, note = ''): boolean {
  const cleared = withTransaction(() => {
    const changed = clearNeedsReview(skill.id);
    if (changed) {
      insertSkillEvent({
        skillId: skill.id,
        slug: skill.slug,
        scope: skill.scope,
        kind: 'review:cleared',
        status: 'cleared',
        actorUserId: actor.userId,
        actorRole: actor.isAdmin ? 'admin' : 'member',
        detail: JSON.stringify({
          note: cleanNote(note),
          helped: skill.helpedCount,
          misleading: skill.misleadingCount,
        }),
      });
    }
    return changed;
  });
  if (cleared) invalidateForSkill(skill);
  return cleared;
}

/** The automated exit: a save that writes a new content version clears the flag (R-03). */
export function noteContentReviewClear(skill: Skill, actor: SkillFeedbackActor, note: string): void {
  insertSkillEvent({
    skillId: skill.id,
    slug: skill.slug,
    scope: skill.scope,
    kind: 'review:cleared',
    status: 'cleared',
    actorUserId: actor.userId,
    actorRole: actor.isAdmin ? 'admin' : 'member',
    detail: note,
  });
}

/* ---- who may rate what -------------------------------------------------------------- */

/** A member's own row, else a platform row they can actually see (`R-04`). */
export function memberFeedbackTarget(actor: SkillFeedbackActor, id: string): Skill {
  const own = getSkill(actor.userId, id);
  if (own) return own;
  const skill = getSkillAnyScope(id);
  if (!skill || skill.scope !== 'platform') throw skillNotFoundError();
  const user = getUserById(actor.userId);
  const access: KeyAccess = {
    tier: actor.isAdmin ? null : user?.tier ?? 'basic',
    restricted: !actor.isAdmin,
    userId: actor.userId,
  };
  const visible = skill.enabled && skill.status === 'published' && isTierVisible(skill, access);
  // One 404 for "does not exist", "somebody else's" and "not for your tier": never an oracle.
  if (!visible) throw skillNotFoundError();
  return skill;
}

/** An administrator rates any row, platform or a member's. */
export function adminFeedbackTarget(id: string): Skill {
  const skill = getSkillAnyScope(id);
  if (!skill) throw skillNotFoundError();
  return skill;
}
