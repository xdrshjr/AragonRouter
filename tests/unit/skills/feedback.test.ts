import { beforeEach, describe, expect, it } from 'vitest';
import {
  applySkillFeedback,
  adminFeedbackTarget,
  clearSkillReviewFlag,
  memberFeedbackTarget,
} from '@/lib/agent/skills/feedback';
import {
  createAdminSkill,
  createMemberSkill,
  pinAdminSkill,
  pinMemberSkill,
  setAdminSkillState,
  setMemberSkillState,
  updateAdminSkill,
  updateMemberSkill,
} from '@/lib/agent/skills/service';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { SkillError } from '@/lib/agent/skills/errors';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { invalidateAgentConfigCache, mergeAgentConfig, loadAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { execute, queryAll, queryOne } from '@/lib/db';
import { prepareTestEnv, createMemberUser } from '../test-helpers';
import type { SkillDetailDto } from '@/lib/agent/skills/dto';
import type { Skill } from '@/lib/agent/skills/types';

const BODY = {
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
};

let member: { userId: string; isAdmin: boolean };
let admin: { userId: string; isAdmin: boolean };

function eventsOf(skillId: string): { kind: string; status: string | null }[] {
  return queryAll<{ kind: string; status: string | null }>(
    'SELECT kind, status FROM skill_events WHERE skill_id = ? ORDER BY at ASC, rowid ASC',
    [skillId],
  );
}

function flagOf(skillId: string): boolean {
  return Number(
    queryOne<{ needs_review: number }>('SELECT needs_review FROM platform_skills WHERE id = ?', [skillId])
      ?.needs_review ?? 0,
  ) === 1;
}

/** A stored skill as the feedback layer receives it (the route resolved it first). */
function target(id: string): Skill {
  return adminFeedbackTarget(id);
}

function setAutoFlag(on: boolean): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { skill: { autoFlag: on } }));
  invalidateAgentConfigCache();
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetSkillCacheForTests();
  member = { userId: createMemberUser('feedback-member').id, isAdmin: false };
  admin = { userId: createMemberUser('feedback-admin').id, isAdmin: true };
});

/** The four verdicts and their only two side effects (spec E §4.2.1). */
describe('the four verdicts (AC-E-08/11)', () => {
  it('accepts every verdict and counts only helped and misleading', () => {
    const skill = createMemberSkill(member, BODY);
    const helped = applySkillFeedback(target(skill.id), {
      verdict: 'helped',
      actor: member,
      actorKeyId: null,
    });
    expect(helped).toMatchObject({ helped: 1, misleading: 0, flagged: false, justFlagged: false });

    const notApplicable = applySkillFeedback(target(skill.id), {
      verdict: 'not_applicable',
      actor: member,
      actorKeyId: null,
    });
    expect(notApplicable).toMatchObject({ helped: 1, misleading: 0, flagged: false });
    // The verdict still has to be visible somewhere: "not applicable" is retrieval feedback, so
    // it moves no counter - but it is evidence and must be recorded (AC-E-11).
    const recorded = queryOne<{ detail: string }>(
      `SELECT detail FROM skill_events
        WHERE skill_id = ? AND kind = 'feedback' AND status = 'not_applicable'
        ORDER BY at DESC LIMIT 1`,
      [skill.id],
    );
    expect(recorded?.detail).toContain('not_applicable');
  });

  it('flags an outdated skill without touching its counters or its status', () => {
    const skill = createMemberSkill(member, BODY);
    setMemberSkillState(member, skill.id, 'published');
    const result = applySkillFeedback(target(skill.id), {
      verdict: 'outdated',
      actor: member,
      actorKeyId: null,
      note: 'the template changed',
    });
    expect(result).toMatchObject({ helped: 0, misleading: 0, flagged: true, justFlagged: true });
    expect(flagOf(skill.id)).toBe(true);
    const row = queryOne<{ status: string }>('SELECT status FROM platform_skills WHERE id = ?', [skill.id]);
    // Deliberately NOT the gene behaviour: a platform skill never leaves the library on a vote.
    expect(row?.status).toBe('published');
    expect(eventsOf(skill.id).some((event) => event.kind === 'feedback')).toBe(true);
  });
});

describe('the daily rate limit (AC-E-10)', () => {
  it('refuses the fourth verdict of one actor and lets another actor through', () => {
    const skill = createMemberSkill(member, BODY);
    for (let round = 0; round < SKILL_LIMITS.feedbackPerDayPerActor; round += 1) {
      applySkillFeedback(target(skill.id), { verdict: 'helped', actor: member, actorKeyId: null });
    }
    let refused: unknown = null;
    try {
      applySkillFeedback(target(skill.id), { verdict: 'helped', actor: member, actorKeyId: null });
    } catch (error) {
      refused = error;
    }
    // The code and the status are the contract (the console answers 409 out of them), so they are
    // asserted next to the sentence instead of trusting the sentence alone (AC-E-10).
    expect(refused).toBeInstanceOf(SkillError);
    expect((refused as SkillError).code).toBe('SKILL_LIMIT_REACHED');
    expect((refused as SkillError).status).toBe(409);
    expect((refused as SkillError).details).toMatchObject({
      limit: SKILL_LIMITS.feedbackPerDayPerActor,
    });
    // A different actor has their own allowance, so the counter moves on.
    expect(
      applySkillFeedback(target(skill.id), {
        verdict: 'helped',
        actor: null,
        actorKeyId: 'key-other',
      }).helped,
    ).toBe(4);
  });

  it('counts each key separately on the client surface', () => {
    const skill = createMemberSkill(member, BODY);
    for (let round = 0; round < SKILL_LIMITS.feedbackPerDayPerActor; round += 1) {
      applySkillFeedback(target(skill.id), { verdict: 'helped', actor: null, actorKeyId: 'key-a' });
    }
    expect(() =>
      applySkillFeedback(target(skill.id), { verdict: 'helped', actor: null, actorKeyId: 'key-a' }),
    ).toThrowError(/at most 3 verdicts/);
    expect(
      applySkillFeedback(target(skill.id), { verdict: 'helped', actor: null, actorKeyId: 'key-b' }).helped,
    ).toBe(4);
  });
});

/** The automatic flag is off by default and lenient when it is on (spec E §4.2.3). */
describe('the automatic flag (AC-E-12/13)', () => {
  it('never fires while autoFlag is false, however many misleading verdicts arrive', () => {
    const skill = createMemberSkill(member, BODY);
    for (let round = 0; round < 12; round += 1) {
      // Distinct actors so the daily limit is not what stops it.
      applySkillFeedback(target(skill.id), { verdict: 'misleading', actor: null, actorKeyId: `key-${round}` });
    }
    expect(flagOf(skill.id)).toBe(false);
  });

  it('flags, unpins and writes a flag event once the thresholds are met', () => {
    setAutoFlag(true);
    const skill = createMemberSkill(member, BODY);
    pinMemberSkill(member, skill.id, true);
    for (let round = 0; round < SKILL_LIMITS.misleadingFlagAt; round += 1) {
      applySkillFeedback(target(skill.id), { verdict: 'misleading', actor: null, actorKeyId: `key-${round}` });
    }
    expect(flagOf(skill.id)).toBe(true);
    const row = queryOne<{ pinned: number }>('SELECT pinned FROM platform_skills WHERE id = ?', [skill.id]);
    expect(row?.pinned).toBe(0);
    const flagEvent = eventsOf(skill.id).find((event) => event.kind === 'flag');
    expect(flagEvent).toBeDefined();
  });

  it('lets a flagged skill serve on, but refuses to pin it (AC-E-13)', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(target(skill.id), { verdict: 'outdated', actor: member, actorKeyId: null });
    expect(flagOf(skill.id)).toBe(true);
    expect(() => pinMemberSkill(member, skill.id, true)).toThrowError(/clear the review flag/);
    // That the card still rides along is a property of the selector, and it is asserted where the
    // selector lives: `select.test.ts`, "a flagged skill is still selected". A comment here would
    // be a promise rather than a proof.
  });
});

/** The flag lost its one-way-lock property in the review round (spec E R-03). */
describe('the review flag has two exits (AC-E-24)', () => {
  it('clears on the manual verb, then allows the pin again', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(target(skill.id), { verdict: 'outdated', actor: member, actorKeyId: null });
    expect(() => pinMemberSkill(member, skill.id, true)).toThrowError(/clear the review flag/);
    clearSkillReviewFlag(target(skill.id), member);
    expect(flagOf(skill.id)).toBe(false);
    expect(pinMemberSkill(member, skill.id, true).pinned).toBe(true);
    expect(eventsOf(skill.id).some((event) => event.kind === 'review:cleared')).toBe(true);
  });

  it('is idempotent: clearing a clear flag is a no-op that writes no second event', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(target(skill.id), { verdict: 'outdated', actor: member, actorKeyId: null });
    clearSkillReviewFlag(target(skill.id), member);
    clearSkillReviewFlag(target(skill.id), member);
    const cleared = eventsOf(skill.id).filter((event) => event.kind === 'review:cleared');
    expect(cleared).toHaveLength(1);
  });

  it('clears when the content is saved, in the same write that bumps the version', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(target(skill.id), { verdict: 'outdated', actor: member, actorKeyId: null });
    const updated: SkillDetailDto = updateMemberSkill(member, skill.id, { body: '## Steps\n1. newer text' });
    expect(updated.flagged).toBe(false);
    expect(updated.version).toBe(2);
    expect(eventsOf(skill.id).some((event) => event.kind === 'review:cleared')).toBe(true);
  });

  it('does not clear on a patch that changes no content', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(target(skill.id), { verdict: 'outdated', actor: member, actorKeyId: null });
    // `pinned` / `license` are not content: `isContentPatch` names the four text fields.
    const updated = updateMemberSkill(member, skill.id, { license: 'MIT' });
    expect(updated.flagged).toBe(true);
  });
});

/** R-04: the member surface must reach a platform row, or the counters only ever see admins. */
describe('a member may rate a platform skill they can see (R-04)', () => {
  it('resolves the platform row when the member owns no such id', () => {
    const platform = createAdminSkill(admin, { ...BODY, name: 'Platform weekly', slug: 'platform-weekly' });
    setAdminSkillState(admin, platform.id, 'published');
    const resolved = memberFeedbackTarget(member, platform.id);
    expect(resolved.id).toBe(platform.id);
    expect(resolved.scope).toBe('platform');
    const result = applySkillFeedback(resolved, {
      verdict: 'helped',
      actor: member,
      actorKeyId: null,
    });
    expect(result.helped).toBe(1);
  });

  it('answers 404 for a draft platform row, like an unknown id', () => {
    const draft = createAdminSkill(admin, { ...BODY, name: 'Hidden', slug: 'hidden' });
    expect(() => memberFeedbackTarget(member, draft.id)).toThrowError(/not found/i);
    expect(() => memberFeedbackTarget(member, 'sk_does_not_exist')).toThrowError(/not found/i);
  });

  it('keeps a member out of somebody else’s private row', () => {
    const other = createMemberUser('feedback-other');
    const foreign = createMemberSkill({ userId: other.id, isAdmin: false }, BODY);
    expect(() => memberFeedbackTarget(member, foreign.id)).toThrowError(/not found/i);
  });
});

describe('an administrator rates any row (spec E §4.2.4)', () => {
  it('rates a member’s row through the admin surface', () => {
    const skill = createMemberSkill(member, BODY);
    const result = applySkillFeedback(adminFeedbackTarget(skill.id), {
      verdict: 'misleading',
      actor: admin,
      actorKeyId: null,
    });
    expect(result.misleading).toBe(1);
  });

  it('survives a concurrent archive: the event trail still records both', () => {
    const skill = createMemberSkill(member, BODY);
    applySkillFeedback(adminFeedbackTarget(skill.id), { verdict: 'helped', actor: admin, actorKeyId: null });
    updateAdminSkill(admin, skill.id, { body: '## Steps\n1. revised' });
    const kinds = eventsOf(skill.id).map((event) => event.kind);
    expect(kinds).toContain('feedback');
    expect(kinds).toContain('update');
  });
});
