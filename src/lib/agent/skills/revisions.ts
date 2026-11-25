/**
 * Version history (spec SK 7.7, AC-SK-17): the revision moves only when the visible text
 * changes, the newest ten are kept, and a rollback is itself a version (`actor='restore'`).
 *
 * Publishing is deliberately not a version (spec R2 §4.2): `setMemberSkillState` writes no
 * snapshot, so twelve publish round-trips cannot push real content out of the ten kept rows.
 * The evidence for a publish lives in `skill_events` (`state:published`). Nothing in this
 * module changed for that rule - the writers are the callers - so it is written down here.
 */
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { skillConflictError, skillNotFoundError } from '@/lib/agent/skills/errors';
import { toRevision, type SkillRevisionRow } from '@/lib/agent/skills/rows';
import { getSkillAnyScope, getSkill } from '@/lib/agent/skills/repository';
import type { Skill, SkillRevision, SkillRevisionActor } from '@/lib/agent/skills/types';

export function listRevisions(skillId: string, limit = SKILL_LIMITS.revisionKeep): SkillRevision[] {
  return queryAll<SkillRevisionRow>(
    'SELECT * FROM skill_revisions WHERE skill_id = ? ORDER BY revision DESC LIMIT ?',
    [skillId, Math.min(Math.max(limit, 1), SKILL_LIMITS.revisionKeep)],
  ).map(toRevision);
}

export function getRevision(skillId: string, revision: number): SkillRevision | null {
  const row = queryOne<SkillRevisionRow>(
    'SELECT * FROM skill_revisions WHERE skill_id = ? AND revision = ?',
    [skillId, revision],
  );
  return row ? toRevision(row) : null;
}

/** The revision counter of the skill row itself (a patch may not set it). */
export function setRevisionNumber(skillId: string, revision: number): void {
  execute('UPDATE platform_skills SET revision = ? WHERE id = ?', [revision, skillId]);
}

/** Copy the current state of `skill` into its revision row and prune the tail. */
export function writeRevision(
  skill: Skill,
  actor: SkillRevisionActor,
  note = '',
  now: number = Date.now(),
): void {
  withTransaction(() => {
    execute(
      `INSERT INTO skill_revisions
         (skill_id, revision, name, description, when_to_use, body, frontmatter_json, tags_json,
          models_json, tiers_json, actor, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (skill_id, revision) DO UPDATE SET
         name = excluded.name, description = excluded.description,
         when_to_use = excluded.when_to_use, body = excluded.body,
         frontmatter_json = excluded.frontmatter_json, tags_json = excluded.tags_json,
         models_json = excluded.models_json, tiers_json = excluded.tiers_json,
         actor = excluded.actor, note = excluded.note`,
      [
        skill.id,
        skill.revision,
        skill.name,
        skill.description,
        skill.whenToUse,
        skill.body,
        JSON.stringify(skill.frontmatter),
        JSON.stringify(skill.tags),
        skill.models === null ? null : JSON.stringify(skill.models),
        skill.tiers === null ? null : JSON.stringify(skill.tiers),
        actor,
        note.slice(0, 200),
        now,
      ],
    );
    pruneRevisions(skill.id);
  });
}

/** Keep the newest `revisionKeep` versions; a trimmed version is gone for good. */
export function pruneRevisions(skillId: string, keep: number = SKILL_LIMITS.revisionKeep): number {
  const row = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM skill_revisions WHERE skill_id = ?', [skillId]);
  const total = Number(row?.n ?? 0);
  if (total <= keep) return 0;
  const keepRows = queryAll<{ revision: number }>(
    'SELECT revision FROM skill_revisions WHERE skill_id = ? ORDER BY revision DESC LIMIT ?',
    [skillId, keep],
  );
  const oldestKept = keepRows[keepRows.length - 1]?.revision ?? 0;
  return execute('DELETE FROM skill_revisions WHERE skill_id = ? AND revision < ?', [
    skillId,
    oldestKept,
  ]).changes;
}

/**
 * The maintenance beat's version of {@link pruneRevisions}: the same rule for every skill, in
 * one statement.
 *
 * `ROW_NUMBER() OVER (PARTITION BY skill_id ...)` spells the partition out. The earlier
 * correlated form referenced the outer row from inside a FROM-clause subquery, which SQLite
 * reads as a non-correlated query once the alias is ambiguous - one bad parse there deletes
 * nearly every version, so the shape is worth being explicit about.
 */
export function pruneAllRevisions(keep: number = SKILL_LIMITS.revisionKeep): number {
  return execute(
    `DELETE FROM skill_revisions WHERE rowid IN (
       SELECT rowid FROM (
         SELECT rowid AS rowid,
                ROW_NUMBER() OVER (PARTITION BY skill_id ORDER BY revision DESC) AS rn
           FROM skill_revisions
       ) WHERE rn > ?
     )`,
    [keep],
  ).changes;
}

/**
 * Point the skill back at `revision`'s text. The rollback writes a new revision with
 * `actor='restore'`, so a rollback is itself undoable.
 *
 * @throws SkillError `SKILL_NOT_FOUND` unknown skill/version, `SKILL_CONFLICT` when the
 *   version already is the current one
 */
export function restoreRevision(
  ownerUserId: string | null,
  id: string,
  revision: number,
  now: number = Date.now(),
): Skill {
  const skill = getSkill(ownerUserId, id);
  if (!skill) throw skillNotFoundError();
  const target = getRevision(skill.id, revision);
  if (!target) throw skillNotFoundError('revision');
  if (target.body === skill.body && target.name === skill.name) {
    throw skillConflictError('that version is already the current one');
  }
  const nextRevision = skill.revision + 1;
  execute(
    `UPDATE platform_skills SET name = ?, description = ?, when_to_use = ?, body = ?,
       tags_json = ?, models_json = ?, tiers_json = ?, revision = ?,
       bytes = length(cast(? AS blob)) + ifnull(
         (SELECT SUM(bytes) FROM skill_files WHERE skill_id = platform_skills.id), 0),
       updated_at = ?
     WHERE id = ?`,
    [
      target.name,
      target.description,
      target.whenToUse,
      target.body,
      JSON.stringify(target.tags),
      target.models === null ? null : JSON.stringify(target.models),
      target.tiers === null ? null : JSON.stringify(target.tiers),
      nextRevision,
      target.body,
      now,
      skill.id,
    ],
  );
  const restored = getSkillAnyScope(skill.id);
  if (!restored) throw skillNotFoundError();
  writeRevision(restored, 'restore', `restored from v${revision}`, now);
  return restored;
}
