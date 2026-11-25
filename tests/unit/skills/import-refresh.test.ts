import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyImportJob,
  createImportJob,
  getImportJob,
  setJobStatus,
} from '@/lib/agent/skills/import/jobs';
import {
  deleteMemberSkill,
  getMemberSkill,
  memberRevisions,
} from '@/lib/agent/skills/service';
import { setSkillState } from '@/lib/agent/skills/repository';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { queryAll } from '@/lib/db';
import { SkillError } from '@/lib/agent/skills/errors';
import type { SkillDraft } from '@/lib/agent/skills/types';
import { setupStore } from '../agent/helpers/store';

const URL_ONE = 'https://example.test/how-we-write';

let users: { a: string; b: string };
let member: { userId: string; isAdmin: boolean };

function failureOf(run: () => unknown): SkillError {
  try {
    run();
  } catch (error) {
    if (error instanceof SkillError) return error;
    throw error;
  }
  throw new Error('expected a SkillError');
}

function draftOf(body: string): SkillDraft {
  return {
    filename: 'how-we-write.md',
    slug: 'how-we-write',
    name: 'How we write',
    description: 'House writing style',
    whenToUse: 'the user asks how we write',
    body,
    frontmatter: {},
    license: null,
    tags: ['writing'],
  };
}

/** Queue a job, mark it finished with a draft, and return its id. */
function finishedJob(body: string, url = URL_ONE): string {
  const created = createImportJob(users.a, url);
  setJobStatus(created.job.id, 'succeeded', { draft: draftOf(body) });
  return created.job.id;
}

interface AppliedRow {
  id: string;
  applied_skill_id: string | null;
}

/** The `applied_skill_id` column as stored, newest task last. */
function appliedColumn(): (string | null)[] {
  return queryAll<AppliedRow>('SELECT id, applied_skill_id FROM skill_import_jobs ORDER BY created_at ASC').map(
    (row) => row.applied_skill_id,
  );
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  invalidateAgentConfigCache();
  member = { userId: users.a, isAdmin: false };
});

/**
 * AC-R2-18: the idempotence key is the task, not the URL.
 *
 * Before this round `applyImportJob` looked for "a skill of mine with this URL", so a second
 * import of the same page could never be applied (409, forever) and the task row stayed
 * `succeeded` with no record of what it had produced.
 */
describe('import apply is idempotent per task and can refresh (AC-R2-18)', () => {
  it('records which skill the task produced', () => {
    const id = finishedJob('## Steps\n1. first text');
    const applied = applyImportJob(users.a, id);
    expect(applied.mode).toBe('create');
    expect(appliedColumn()).toEqual([applied.skillId]);
    expect(getImportJob(users.a, id)?.appliedSkillId).toBe(applied.skillId);
  });

  it('refuses to apply the same task twice in create mode', () => {
    const id = finishedJob('## Steps\n1. first text');
    applyImportJob(users.a, id);
    const failure = failureOf(() => applyImportJob(users.a, id));
    expect(failure.code).toBe('SKILL_CONFLICT');
    expect(failure.message).toContain('already applied');
  });

  it('updates the existing skill in refresh mode and keeps a version', () => {
    const first = finishedJob('## Steps\n1. first text');
    const created = applyImportJob(users.a, first);
    const before = getMemberSkill(member, created.skillId);
    expect(before.body).toContain('first text');

    // A second import of the same page: a new task, a new draft, the same skill.
    const second = finishedJob('## Steps\n1. second text');
    const refreshed = applyImportJob(users.a, second, { mode: 'refresh' });
    expect(refreshed.mode).toBe('refresh');
    expect(refreshed.skillId).toBe(created.skillId);

    const after = getMemberSkill(member, refreshed.skillId);
    expect(after.body).toContain('second text');
    expect(after.version).toBe(before.version + 1);
    const revisions = memberRevisions(member, refreshed.skillId);
    expect(revisions[0]?.actor).toBe('import');
    // The old text survives as a revertible version, not as a silent overwrite.
    expect(revisions.map((revision) => revision.revision)).toContain(before.version);
  });

  it('degrades to create when the skill it remembers is gone', () => {
    const first = finishedJob('## Steps\n1. first text');
    const created = applyImportJob(users.a, first);
    deleteMemberSkill(member, created.skillId);

    const second = finishedJob('## Steps\n1. second text');
    const applied = applyImportJob(users.a, second, { mode: 'refresh' });
    // The intent was "bring this page's content in", not "update a row that no longer exists".
    expect(applied.mode).toBe('create');
    expect(applied.skillId).not.toBe(created.skillId);
    expect(getMemberSkill(member, applied.skillId).body).toContain('second text');
  });

  it('names the existing skill when create would duplicate its URL', () => {
    const first = finishedJob('## Steps\n1. first text');
    applyImportJob(users.a, first);
    // A different task for the same page, applied as a create.
    const second = finishedJob('## Steps\n1. second text');
    const failure = failureOf(() => applyImportJob(users.a, second));
    expect(failure.code).toBe('SKILL_CONFLICT');
    expect(failure.message).toContain('how-we-write');
    expect(failure.message).toContain("mode='refresh'");
  });

  it('refuses a refresh of an archived skill', () => {
    const first = finishedJob('## Steps\n1. first text');
    const created = applyImportJob(users.a, first);
    // Archived through the repository writer: the archive budget is not what is under test.
    setSkillState(users.a, created.skillId, 'archived', users.a);

    const second = finishedJob('## Steps\n1. second text');
    const failure = failureOf(() => applyImportJob(users.a, second, { mode: 'refresh' }));
    expect(failure.code).toBe('SKILL_CONFLICT');
    expect(failure.message).toContain('archive');
  });

  it('refuses a foreign task', () => {
    const id = finishedJob('## Steps\n1. first text');
    expect(failureOf(() => applyImportJob(users.b, id)).code).toBe('SKILL_NOT_FOUND');
  });
});
