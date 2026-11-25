/**
 * Attachments (spec SK 5.10, 7.7): text only, a whitelisted path shape, at most eight files
 * and 128 KiB in total. The gateway never executes or serves them - they are readable
 * material a client fetches through `GET /api/v1/skills/{slug}`.
 */
import { execute, queryAll, withTransaction } from '@/lib/db';
import { sha256Hex } from '@/lib/agent/text';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { skillNotFoundError } from '@/lib/agent/skills/errors';
import { assertFileBudget, validateSkillFile, type IncomingSkillFile } from '@/lib/agent/skills/validate';
import { getSkill } from '@/lib/agent/skills/repository';
import type { SkillFile } from '@/lib/agent/skills/types';
import type { SkillFileRow } from '@/lib/agent/skills/rows';

function toFile(row: SkillFileRow): SkillFile {
  return {
    path: row.path,
    content: row.content,
    bytes: Number(row.bytes),
    sha256: row.sha256,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listFiles(skillId: string): SkillFile[] {
  return queryAll<SkillFileRow>('SELECT * FROM skill_files WHERE skill_id = ? ORDER BY path ASC', [skillId]).map(
    toFile,
  );
}

/** Paths, sizes and hashes only: the index a console list or an envelope card needs. */
export function listFileIndex(skillId: string): { path: string; bytes: number; sha256: string }[] {
  return queryAll<SkillFileRow>(
    'SELECT path, bytes, sha256, content, created_at, updated_at, skill_id FROM skill_files WHERE skill_id = ? ORDER BY path ASC',
    [skillId],
  ).map((row) => ({ path: row.path, bytes: Number(row.bytes), sha256: row.sha256 }));
}

export function totalFileBytes(skillId: string): number {
  return listFiles(skillId).reduce((sum, file) => sum + file.bytes, 0);
}

/**
 * Insert or replace one attachment.
 *
 * @throws SkillError `SKILL_VALIDATION` / `SKILL_PAYLOAD_TOO_LARGE` / `SKILL_TAG_REJECTED` /
 *   `SKILL_SECRET_DETECTED` / `SKILL_LIMIT_REACHED`, `SKILL_NOT_FOUND` for a foreign id
 */
export function upsertFile(
  ownerUserId: string | null,
  skillId: string,
  input: IncomingSkillFile,
  now: number = Date.now(),
): SkillFile[] {
  const skill = getSkill(ownerUserId, skillId);
  if (!skill) throw skillNotFoundError();
  const clean = validateSkillFile(input);
  const existing = listFiles(skill.id);
  const replaced = existing.find((file) => file.path === clean.path);
  const count = replaced ? existing.length : existing.length + 1;
  const total = existing.reduce((sum, file) => sum + file.bytes, 0) - (replaced?.bytes ?? 0) + clean.bytes;
  assertFileBudget(count, total);
  withTransaction(() => {
    execute(
      `INSERT INTO skill_files (skill_id, path, content, bytes, sha256, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (skill_id, path) DO UPDATE SET
         content = excluded.content, bytes = excluded.bytes, sha256 = excluded.sha256,
         updated_at = excluded.updated_at`,
      [skill.id, clean.path, clean.content, clean.bytes, clean.sha256, now, now],
    );
    touchBytes(skill.id, now);
  });
  return listFiles(skill.id);
}

export function deleteFile(
  ownerUserId: string | null,
  skillId: string,
  path: string,
  now: number = Date.now(),
): SkillFile[] {
  const skill = getSkill(ownerUserId, skillId);
  if (!skill) throw skillNotFoundError();
  execute('DELETE FROM skill_files WHERE skill_id = ? AND path = ?', [skill.id, path]);
  touchBytes(skill.id, now);
  return listFiles(skill.id);
}

/** `bytes` is body + attachments: the console's capacity board reads it. */
export function touchBytes(skillId: string, now: number = Date.now()): void {
  execute(
    `UPDATE platform_skills
        SET bytes = length(cast(body AS blob)) + ifnull(
              (SELECT SUM(bytes) FROM skill_files WHERE skill_id = platform_skills.id), 0),
            updated_at = ?
      WHERE id = ?`,
    [now, skillId],
  );
}

export function hashFileContent(content: string): string {
  return sha256Hex(content);
}

export { SKILL_LIMITS };
