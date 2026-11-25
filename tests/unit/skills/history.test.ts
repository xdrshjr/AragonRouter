import { beforeEach, describe, expect, it } from 'vitest';
import {
  createMemberSkill,
  memberRevisions,
  setMemberSkillState,
  updateMemberSkill,
} from '@/lib/agent/skills/service';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { queryAll } from '@/lib/db';
import { setupStore } from '../agent/helpers/store';

let users: { a: string; b: string };
let actor: { userId: string; isAdmin: boolean };

const BASE = {
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md',
};

interface RevisionRow {
  revision: number;
  body: string;
}

function revisionsOf(skillId: string): RevisionRow[] {
  return queryAll<RevisionRow>(
    'SELECT revision, body FROM skill_revisions WHERE skill_id = ? ORDER BY revision ASC',
    [skillId],
  );
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  actor = { userId: users.a, isAdmin: false };
});

/**
 * AC-R2-04: publishing must not produce a version.
 *
 * Before this round `setMemberSkillState` bumped `revision` and wrote a snapshot inside the
 * `published` branch without comparing fingerprints, so ten publishes pushed ten identical
 * snapshots through the ten-version window and the real content history fell out of it.
 */
describe('version history counts content, not state changes (AC-R2-04)', () => {
  it('keeps revision 4 after three edits and twelve publish round-trips', () => {
    const created = createMemberSkill(actor, BASE);
    expect(created.version).toBe(1);

    updateMemberSkill(actor, created.id, { body: '## Steps\n1. second text' });
    updateMemberSkill(actor, created.id, { body: '## Steps\n1. third text' });
    const edited = updateMemberSkill(actor, created.id, { body: '## Steps\n1. fourth text' });
    expect(edited.version).toBe(4);

    // `assertStateTransition` refuses a second publish in a row, so the loop must alternate.
    for (let round = 0; round < 12; round += 1) {
      setMemberSkillState(actor, created.id, 'published');
      setMemberSkillState(actor, created.id, 'draft');
    }

    const afterPublishing = memberRevisions(actor, created.id);
    expect(afterPublishing).toHaveLength(4);
    const rows = revisionsOf(created.id);
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3, 4]);
    // Every kept snapshot is a different body: no duplicates squeezed the window.
    expect(new Set(rows.map((row) => row.body)).size).toBe(4);
    expect(rows).toHaveLength(4);
  });

  it('still advances the revision when the visible text changes after a publish', () => {
    const created = createMemberSkill(actor, BASE);
    setMemberSkillState(actor, created.id, 'published');
    const edited = updateMemberSkill(actor, created.id, { body: '## Steps\n1. newer text' });
    expect(edited.version).toBe(2);
    expect(memberRevisions(actor, created.id).map((row) => row.revision)).toEqual([2, 1]);
  });

  /**
   * AC-E-16: publishing is never blocked by the checklist, but the verdict is kept.
   *
   * `skill_events.detail` is where the evidence lives, next to the optional operator note.
   */
  it('writes the readiness verdict into the publish event and never blocks it', () => {
    const weak = createMemberSkill(actor, {
      name: 'One sentence only',
      body: 'Write the report the usual way, every Friday.',
      tags: [],
    });
    const published = setMemberSkillState(actor, weak.id, 'published');
    expect(published.status).toBe('published');
    const detail = queryAll<{ detail: string }>(
      "SELECT detail FROM skill_events WHERE skill_id = ? AND kind = 'state:published'",
      [weak.id],
    );
    expect(detail).toHaveLength(1);
    expect(detail[0]?.detail).toContain('readiness=weak');
    expect(detail[0]?.detail).toContain('steps');
  });

  it('keeps an operator note alongside the evidence', () => {
    const skill = createMemberSkill(actor, BASE);
    setMemberSkillState(actor, skill.id, 'published', 'first release');
    const detail = queryAll<{ detail: string }>(
      "SELECT detail FROM skill_events WHERE skill_id = ? AND kind = 'state:published'",
      [skill.id],
    );
    expect(detail[0]?.detail).toContain('first release');
    expect(detail[0]?.detail).toContain('readiness=');
  });

  it('publishes without a snapshot and still records the publish as an event', () => {
    const created = createMemberSkill(actor, BASE);
    const published = setMemberSkillState(actor, created.id, 'published');
    expect(published.status).toBe('published');
    expect(revisionsOf(created.id)).toHaveLength(1);
    const events = queryAll<{ kind: string }>(
      "SELECT kind FROM skill_events WHERE skill_id = ? AND kind LIKE 'state:%' ORDER BY at ASC",
      [created.id],
    ).map((row) => row.kind);
    expect(events).toEqual(['state:published']);
  });
});
