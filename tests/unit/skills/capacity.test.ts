import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAdminSkill,
  createMemberSkill,
  pinAdminSkill,
  pinMemberSkill,
  setAdminSkillState,
  setMemberSkillState,
} from '@/lib/agent/skills/service';
import { setSkillState } from '@/lib/agent/skills/repository';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { countArchivedSkills, countLiveSkills } from '@/lib/agent/skills/repository';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { SkillError } from '@/lib/agent/skills/errors';
import { setupStore } from '../agent/helpers/store';

let users: { a: string; b: string };
let member: { userId: string; isAdmin: boolean };
let admin: { userId: string; isAdmin: boolean };

function failureOf(run: () => unknown): SkillError {
  try {
    run();
  } catch (error) {
    if (error instanceof SkillError) return error;
    throw error;
  }
  throw new Error('expected a SkillError');
}

/** A valid, unique skill for row `index`. */
function inputOf(index: number, slug = `skill-${index}`) {
  return {
    slug,
    name: `Skill ${index}`,
    body: `## Steps\n1. do thing ${index}`,
  };
}

function fillLive(count: number, offset = 0): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push(createMemberSkill(member, inputOf(offset + index)).id);
  }
  return ids;
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  member = { userId: users.a, isAdmin: false };
  admin = { userId: users.a, isAdmin: true };
});

/**
 * AC-R2-05: the quota counts live rows, not archived ones.
 *
 * `countSkills` used to count every status, so archiving a skill freed nothing and the only
 * way out of a full library was a hard delete - which takes the versions with it.
 */
describe('capacity counts live skills only (AC-R2-05)', () => {
  it('frees a slot per archived row and reports which budget was hit', () => {
    const ids = fillLive(SKILL_LIMITS.perUserCap);
    expect(countLiveSkills(users.a)).toBe(SKILL_LIMITS.perUserCap);

    for (const id of ids.slice(0, SKILL_LIMITS.archivedCap)) setMemberSkillState(member, id, 'archived');
    expect(countLiveSkills(users.a)).toBe(SKILL_LIMITS.perUserCap - SKILL_LIMITS.archivedCap);
    expect(countArchivedSkills(users.a)).toBe(SKILL_LIMITS.archivedCap);

    // The freed slots can be filled again.
    fillLive(SKILL_LIMITS.archivedCap, 1000);
    expect(countLiveSkills(users.a)).toBe(SKILL_LIMITS.perUserCap);

    const overflow = failureOf(() => createMemberSkill(member, inputOf(2000)));
    expect(overflow.code).toBe('SKILL_LIMIT_REACHED');
    expect(overflow.details).toMatchObject({ kind: 'live', cap: SKILL_LIMITS.perUserCap });
  });
});

/**
 * AC-R2-06: the archive has its own ceiling, and the two directions are asymmetric - a new
 * archive must fit the archive budget, a restore must fit the live quota.
 */
describe('the archive budget and the live quota are separate (AC-R2-06)', () => {
  it('refuses the archive that would exceed the archive budget', () => {
    for (let index = 0; index < SKILL_LIMITS.archivedCap; index += 1) {
      const created = createMemberSkill(member, inputOf(index));
      setMemberSkillState(member, created.id, 'archived');
    }
    expect(countArchivedSkills(users.a)).toBe(SKILL_LIMITS.archivedCap);

    const extra = createMemberSkill(member, inputOf(500));
    const failure = failureOf(() => setMemberSkillState(member, extra.id, 'archived'));
    expect(failure.code).toBe('SKILL_LIMIT_REACHED');
    expect(failure.details).toMatchObject({ kind: 'archived', cap: SKILL_LIMITS.archivedCap });
    // The refused row keeps working as a draft.
    expect(extra.status).toBe('draft');
  });

  it('keeps an archive that was already over the cap readable and restorable', () => {
    // A library that predates the budget: the writer is the repository, not the state machine,
    // because the state machine is exactly what refuses a new archive.
    for (let index = 0; index < SKILL_LIMITS.archivedCap + 5; index += 1) {
      const created = createMemberSkill(member, inputOf(index));
      setSkillState(users.a, created.id, 'archived', users.a);
    }
    expect(countArchivedSkills(users.a)).toBe(SKILL_LIMITS.archivedCap + 5);

    // Entry is still refused: the budget guards new archives only, it never invalidates
    // data that predates it.
    const extraRow = createMemberSkill(member, inputOf(700));
    const refusal = failureOf(() => setMemberSkillState(member, extraRow.id, 'archived'));
    expect(refusal.code).toBe('SKILL_LIMIT_REACHED');
    expect(refusal.details).toMatchObject({ kind: 'archived' });

    // Exit is never gated by the archive budget: restoring one only needs a live slot.
    const one = createMemberSkill(member, inputOf(900));
    setSkillState(users.a, one.id, 'archived', users.a);
    const restored = setMemberSkillState(member, one.id, 'draft');
    expect(restored.status).toBe('draft');
  });

  it('refuses a restore that would push the live library past the cap', () => {
    const archived = createMemberSkill(member, inputOf(900));
    setMemberSkillState(member, archived.id, 'archived');
    fillLive(SKILL_LIMITS.perUserCap, 0);
    expect(countLiveSkills(users.a)).toBe(SKILL_LIMITS.perUserCap);

    const failure = failureOf(() => setMemberSkillState(member, archived.id, 'draft'));
    expect(failure.code).toBe('SKILL_LIMIT_REACHED');
    expect(failure.details).toMatchObject({ kind: 'live' });
  });

  it('archives and restores a platform row through the administrator surface', () => {
    const created = createAdminSkill(admin, inputOf(7, 'platform-archivable'));
    expect(setAdminSkillState(admin, created.id, 'archived').status).toBe('archived');
    expect(setAdminSkillState(admin, created.id, 'draft').status).toBe('draft');
  });
});

/** AC-R2-07: pinning an already pinned skill is a no-op, not a 409 about the pinned cap. */
describe('pinning is idempotent (AC-R2-07)', () => {
  it('pins twice without an error on the member surface', () => {
    const created = createMemberSkill(member, inputOf(1));
    expect(pinMemberSkill(member, created.id, true).pinned).toBe(true);
    const again = pinMemberSkill(member, created.id, true);
    expect(again.pinned).toBe(true);
    expect(again.version).toBe(created.version);
  });

  it('pins twice without an error on the administrator surface', () => {
    const created = createAdminSkill(admin, inputOf(2, 'platform-skill'));
    expect(pinAdminSkill(admin, created.id, true).pinned).toBe(true);
    expect(pinAdminSkill(admin, created.id, true).pinned).toBe(true);
  });

  it('still refuses the fourth pinned skill with a readable conflict', () => {
    for (let index = 0; index < SKILL_LIMITS.pinnedMax; index += 1) {
      const created = createMemberSkill(member, inputOf(index));
      pinMemberSkill(member, created.id, true);
    }
    const extra = createMemberSkill(member, inputOf(99));
    expect(failureOf(() => pinMemberSkill(member, extra.id, true)).code).toBe('SKILL_CONFLICT');
  });
});
