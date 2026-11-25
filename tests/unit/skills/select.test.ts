import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { resetSkillCacheForTests, loadUserDocs, invalidateSkillUserCache } from '@/lib/agent/skills/cache';
import {
  insertSkill,
  countSkills,
  getSkill,
  listSkills,
  setSkillState,
} from '@/lib/agent/skills/repository';
import { selectSkillCandidates } from '@/lib/agent/skills/select';
import { validateSkillInput } from '@/lib/agent/skills/validate';
import { parseSkillHeader } from '@/lib/agent/skills/select';
import { clampAgentConfig } from '@/lib/agent/config';
import { resetPrefsCacheForTests, patchPrefs, getPrefs } from '@/lib/agent/prefs';
import type { Skill } from '@/lib/agent/skills/types';
import { setupStore, convOf } from '../agent/helpers/store';

let users: { a: string; b: string };

const CONFIG = clampAgentConfig({
  skill: { enabled: true, budgetUnits: 900, retrieveTopK: 2, bodyMaxUnits: 1400 },
});

/** Insert and publish: only a published row is ever eligible for a card. */
function publish(skill: Skill): Skill {
  setSkillState(skill.ownerUserId, skill.id, 'published', skill.createdBy);
  return { ...skill, status: 'published' };
}

function create(ownerUserId: string | null, name: string, body = '## Steps\n1. do the thing'): Skill {
  return publish(insertSkill(ownerUserId, ownerUserId ?? 'admin-1', validateSkillInput({ name, body })));
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  resetPrefsCacheForTests();
});

describe('skill selection (AC-SK-04, AC-SK-07, AC-SK-08)', () => {
  it('returns nothing while the layer is off', () => {
    create(users.a, 'Report weekly');
    resetSkillCacheForTests();
    const off = clampAgentConfig({ skill: { enabled: false } });
    const scope = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    expect(selectSkillCandidates(scope, convOf('write the weekly report'), off)).toEqual([]);
  });

  it('picks the caller own published skill by relevance', () => {
    const skill = create(users.a, 'Report weekly', '## Steps\n1. read the weekly template');
    resetSkillCacheForTests();
    const scope = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const picks = selectSkillCandidates(scope, convOf('please write the weekly report'), CONFIG);
    expect(picks.map((pick) => pick.id)).toEqual([skill.id]);
    expect(picks[0]?.compact).toContain('when:');
  });

  it('never shows another member private skill (AC-SK-33 isolation)', () => {
    create(users.a, 'Alice private report');
    create(users.b, 'Bob private report');
    resetSkillCacheForTests();
    const sentence = 'write the private report';
    const scopeA = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const firstA = selectSkillCandidates(scopeA, convOf(sentence), CONFIG);
    expect(firstA.map((pick) => pick.name)).toEqual(['Alice private report']);
    const scopeB = { ownerUserId: users.b, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const firstB = selectSkillCandidates(scopeB, convOf(sentence), CONFIG);
    expect(firstB.map((pick) => pick.name)).toEqual(['Bob private report']);
    // The platform slot must not have been filled by a member's rows.
    expect(loadUserDocs(users.a).map((doc) => doc.item.name)).toEqual(['Alice private report']);
    invalidateSkillUserCache(users.a);
    expect(selectSkillCandidates(scopeB, convOf(sentence), CONFIG).map((pick) => pick.name)).toEqual([
      'Bob private report',
    ]);
  });

  it('filters by tier and by model scope', () => {
    const tiered = publish(
      insertSkill(
        users.a,
        users.a,
        validateSkillInput({ name: 'Premium report', body: '## Steps\n1. x', tiers: ['premium'] }),
      ),
    );
    const scoped = publish(
      insertSkill(
        users.a,
        users.a,
        validateSkillInput({ name: 'Scoped report', body: '## Steps\n1. x', models: ['claude-only'] }),
      ),
    );
    resetSkillCacheForTests();
    const basic = { ownerUserId: users.a, modelKey: 'other-model', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const names = selectSkillCandidates(basic, convOf('report'), CONFIG).map((pick) => pick.name);
    expect(names).not.toContain('Premium report');
    expect(names).not.toContain('Scoped report');
    const admin = { ...basic, isAdmin: true as const, tier: 'premium' as const };
    const adminNames = selectSkillCandidates(admin, convOf('report'), CONFIG).map((pick) => pick.name);
    expect(adminNames).toContain('Premium report');
    void tiered;
    void scoped;
  });

  it('caps the cards at retrieveTopK and puts pinned first', () => {
    const pinned = publish(
      insertSkill(
        users.a,
        users.a,
        validateSkillInput({ name: 'Pinned report', body: '## Steps\n1. x', pinned: true }),
      ),
    );
    create(users.a, 'Report alpha', '## Steps\n1. alpha');
    create(users.a, 'Report beta', '## Steps\n1. beta');
    resetSkillCacheForTests();
    const scope = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const picks = selectSkillCandidates(scope, convOf('report'), CONFIG);
    expect(picks).toHaveLength(CONFIG.skill.retrieveTopK);
    expect(picks[0]?.id).toBe(pinned.id);
  });

  it('promotes a slug from the header without exempting any gate', () => {
    const alpha = create(users.a, 'Report alpha', '## Steps\n1. alpha');
    create(users.a, 'Report beta', '## Steps\n1. beta');
    resetSkillCacheForTests();
    const scope = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const picks = selectSkillCandidates(scope, convOf('report'), CONFIG, { promoted: [alpha.slug] });
    expect(picks[0]?.id).toBe(alpha.id);
  });

  /**
   * AC-E-13: the review flag is a governance signal, never a service gate.
   *
   * `needs_review = 1` only costs the row its pin slot (`pinMemberSkill` answers 409). The
   * selector must keep serving it, because taking a card offline is not something a verdict is
   * allowed to do (spec E §3.2-5). This case exists so the claim cannot rot into a comment.
   */
  it('still selects a flagged skill (AC-E-13)', () => {
    const flagged = create(users.a, 'Report flagged', '## Steps\n1. do the flagged thing');
    execute('UPDATE platform_skills SET needs_review = 1 WHERE id = ?', [flagged.id]);
    resetSkillCacheForTests();
    const scope = { ownerUserId: users.a, modelKey: 'm', tier: 'basic' as const, isAdmin: false, keyId: 'k' };
    const picks = selectSkillCandidates(scope, convOf('report'), CONFIG);
    expect(picks.map((pick) => pick.id)).toContain(flagged.id);
  });
});

describe('x-aragon-skills parsing (AC-SK-05)', () => {
  it('judges off before reading slugs', () => {
    expect(parseSkillHeader('OFF')).toEqual({ off: true, slugs: [] });
    expect(parseSkillHeader(' off ')).toEqual({ off: true, slugs: [] });
    expect(parseSkillHeader(null)).toEqual({ off: false, slugs: [] });
  });

  it('normalises, de-duplicates, drops invalid slugs and caps at three', () => {
    expect(parseSkillHeader(' A-one , a-one, bad_slug, b-2, c-3, d-4')).toEqual({
      off: false,
      slugs: ['a-one', 'b-2', 'c-3'],
    });
  });
});

describe('member preference chain (AC-SK-35)', () => {
  it('stores skillUse=false and keeps it after another preference is written', () => {
    patchPrefs(users.a, { skillUse: false });
    expect(getPrefs(users.a).skillUse).toBe(false);
    patchPrefs(users.a, { reflection: false });
    expect(getPrefs(users.a).skillUse).toBe(false);
    patchPrefs(users.a, { skillUse: true });
    expect(getPrefs(users.a).skillUse).toBe(true);
  });
});

describe('repository ownership', () => {
  it('scopes every read to its owner', () => {
    const mine = create(users.a, 'Mine');
    expect(getSkill(users.a, mine.id)).not.toBeNull();
    expect(getSkill(users.b, mine.id)).toBeNull();
    expect(getSkill(null, mine.id)).toBeNull();
    expect(listSkills(users.b).rows).toEqual([]);
    expect(countSkills(users.a)).toBe(1);
    expect(countSkills(users.b)).toBe(0);
  });

  it('creates the seven tables and reads them back', () => {
    const names = queryAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map(
      (row) => row.name,
    );
    for (const table of [
      'platform_skills',
      'skill_revisions',
      'skill_files',
      'skill_events',
      'skill_share_links',
      'skill_import_jobs',
      'skill_usage_daily',
    ]) {
      expect(names).toContain(table);
    }
    const column = queryOne<{ name: string }>(
      "SELECT name FROM pragma_table_info('agent_user_prefs') WHERE name = 'skill_use'",
    );
    expect(column?.name).toBe('skill_use');
  });
});
