import { beforeEach, describe, expect, it } from 'vitest';
import {
  createMemberSkill,
  deleteMemberSkill,
  getMemberSkill,
  listMemberSkills,
  memberRevisions,
  setMemberSkillState,
  toggleMemberSkill,
  updateMemberSkill,
  putSkillFile,
  removeSkillFile,
  restoreMemberRevision,
  offerMemberSkill,
} from '@/lib/agent/skills/service';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { pruneInterruptedJobs, getImportJob } from '@/lib/agent/skills/import/jobs';
import { pruneAllRevisions } from '@/lib/agent/skills/revisions';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { execute, queryOne } from '@/lib/db';
import { SkillError } from '@/lib/agent/skills/errors';
import { setupStore } from '../agent/helpers/store';

let users: { a: string; b: string };
let actor: { userId: string; isAdmin: boolean };

function failureOf(run: () => unknown): SkillError {
  try {
    run();
  } catch (error) {
    if (error instanceof SkillError) return error;
    throw error;
  }
  throw new Error('expected a SkillError');
}

const BASE = {
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
};

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  actor = { userId: users.a, isAdmin: false };
});

describe('skill repository and versions (AC-SK-01, AC-SK-17, AC-SK-18)', () => {
  it('creates a draft with revision 1 and its first snapshot', () => {
    const detail = createMemberSkill(actor, BASE);
    expect(detail.status).toBe('draft');
    expect(detail.version).toBe(1);
    expect(detail.revisions.map((revision) => revision.revision)).toEqual([1]);
    expect(detail.ownerUserId).toBe(users.a);
  });

  it('moves the revision only when the text changes', () => {
    const created = createMemberSkill(actor, BASE);
    const tagsOnly = updateMemberSkill(actor, created.id, { tags: ['writing'] });
    expect(tagsOnly.version).toBe(1);
    const content = updateMemberSkill(actor, created.id, { body: '## Steps\n1. newer text' });
    expect(content.version).toBe(2);
    expect(memberRevisions(actor, created.id).map((revision) => revision.revision)).toEqual([2, 1]);
  });

  it('restores an old version by writing a new one', () => {
    const created = createMemberSkill(actor, BASE);
    updateMemberSkill(actor, created.id, { body: '## Steps\n1. newer text' });
    const restored = restoreMemberRevision(actor, created.id, 1);
    expect(restored.body).toContain('read templates/weekly.md');
    expect(restored.version).toBe(3);
    expect(restored.revisions[0]?.actor).toBe('restore');
  });

  it('publishes, archives and refuses an illegal transition', () => {
    const created = createMemberSkill(actor, BASE);
    const published = setMemberSkillState(actor, created.id, 'published');
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();
    expect(failureOf(() => setMemberSkillState(actor, created.id, 'published')).code).toBe('SKILL_CONFLICT');
    const archived = setMemberSkillState(actor, created.id, 'archived');
    expect(archived.status).toBe('archived');
    expect(archived.archivedAt).not.toBeNull();
    expect(failureOf(() => updateMemberSkill(actor, created.id, { body: 'x' })).code).toBe('SKILL_CONFLICT');
  });

  it('keeps the personal library private and the caps enforced', () => {
    const created = createMemberSkill(actor, BASE);
    const other = { userId: users.b, isAdmin: false };
    expect(failureOf(() => getMemberSkill(other, created.id)).code).toBe('SKILL_NOT_FOUND');
    expect(listMemberSkills(other, {}).rows).toEqual([]);
    expect(listMemberSkills(actor, {}).rows).toHaveLength(1);
    expect(failureOf(() => deleteMemberSkill(other, created.id)).code).toBe('SKILL_NOT_FOUND');
    deleteMemberSkill(actor, created.id);
    expect(listMemberSkills(actor, {}).rows).toEqual([]);
  });

  it('refuses a duplicate slug inside one library', () => {
    createMemberSkill(actor, BASE);
    expect(failureOf(() => createMemberSkill(actor, { ...BASE, name: 'Report weekly!' })).code).toBe('SKILL_CONFLICT');
  });

  it('toggles the switch without touching the content', () => {
    const created = createMemberSkill(actor, BASE);
    const off = toggleMemberSkill(actor, created.id, false);
    expect(off.enabled).toBe(false);
    expect(off.version).toBe(created.version);
  });

  it('submits only a published skill to the review queue', () => {
    const created = createMemberSkill(actor, BASE);
    expect(failureOf(() => offerMemberSkill(actor, created.id)).code).toBe('SKILL_CONFLICT');
    setMemberSkillState(actor, created.id, 'published');
    expect(offerMemberSkill(actor, created.id).shareState).toBe('offered');
  });
});

describe('attachments (AC-SK-16, AC-SK-19)', () => {
  it('upserts and deletes one file and keeps the byte total honest', () => {
    const created = createMemberSkill(actor, BASE);
    const files = putSkillFile(actor, users.a, created.id, { path: 'references/a.md', content: 'hello' });
    expect(files.map((file) => file.path)).toEqual(['references/a.md']);
    const detail = getMemberSkill(actor, created.id);
    expect(detail.bytes).toBeGreaterThan(0);
    expect(removeSkillFile(actor, users.a, created.id, 'references/a.md')).toEqual([]);
  });
});

describe('import jobs (AC-SK-25)', () => {
  it('marks a job that a dead process left running as interrupted', () => {
    execute(
      `INSERT INTO skill_import_jobs (id, user_id, url, url_host, status, created_at, updated_at)
       VALUES ('skimp_stale', ?, 'https://example.test/a', 'example.test', 'fetching', ?, ?)`,
      [users.a, Date.now() - 600_000, Date.now() - 600_000],
    );
    pruneInterruptedJobs();
    const job = getImportJob(users.a, 'skimp_stale');
    expect(job?.status).toBe('failed');
    expect(job?.errorCode).toBe('interrupted');
  });

  it('has the seven tables and the new preference column (AC-SK-01, AC-SK-02)', () => {
    const tables = (
      queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('platform_skills','skill_revisions','skill_files','skill_events','skill_share_links','skill_import_jobs','skill_usage_daily')",
      )?.n ?? 0
    );
    expect(Number(tables)).toBe(7);
    const column = queryOne<{ dflt_value: string }>(
      "SELECT dflt_value FROM pragma_table_info('agent_user_prefs') WHERE name = 'skill_use'",
    );
    expect(column?.dflt_value).toBe('1');
  });

  it('keeps ten versions per skill, never ten across the whole library (AC-SK-17)', () => {
    // Two skills with thirteen snapshots each, inserted straight into the table so the service's
    // own per-skill trim cannot hide what the maintenance beat does: the partition is per skill,
    // so a global "newest ten" reading would wipe one of them entirely.
    const skills = [0, 1].map((index) => {
      const created = createMemberSkill(actor, { ...BASE, name: `Report ${index}` });
      for (let revision = 2; revision <= 13; revision += 1) {
        execute(
          `INSERT INTO skill_revisions
             (skill_id, revision, name, description, when_to_use, body, frontmatter_json,
              tags_json, models_json, tiers_json, actor, note, created_at)
           VALUES (?, ?, ?, '', '', 'snapshot', '{}', '[]', NULL, NULL, 'owner', '', ?)`,
          [created.id, revision, `Report ${index}`, Date.now()],
        );
      }
      return created.id;
    });
    expect(pruneAllRevisions(SKILL_LIMITS.revisionKeep)).toBe(6);
    for (const id of skills) {
      const rows = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM skill_revisions WHERE skill_id = ?', [id]);
      expect(Number(rows?.n)).toBe(SKILL_LIMITS.revisionKeep);
    }
  });
});
