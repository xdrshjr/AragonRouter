/**
 * The only write gate of the skill library (spec SK §4.3-4, §8.1).
 *
 * Every read and write takes the owner first: `null` means the platform library, a user id
 * means that member's own library. The SQL always carries the owner, so a member can never
 * reach another member's row even if a route forgot a check - an unknown or foreign id is
 * indistinguishable from a missing one (`null` here, 404 at the route).
 */
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { newId } from '@/lib/agent/skills/ids';
import { encodeVec, embed } from '@/lib/agent/gene/hashvec';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { skillConflictError, skillLimitError, skillNotFoundError, type SkillError } from '@/lib/agent/skills/errors';
import { toSkill, type SkillRevisionRow, type SkillRow } from '@/lib/agent/skills/rows';
import type { CleanSkill, Skill, SkillStatus } from '@/lib/agent/skills/types';

export interface ListSkillOptions {
  status?: SkillStatus;
  enabled?: boolean;
  share?: 'none' | 'offered' | 'adopted' | 'rejected';
  q?: string;
  limit?: number;
  cursor?: string | null;
}

export interface SkillEventInput {
  skillId: string | null;
  slug: string | null;
  scope: string | null;
  kind: string;
  status?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  detail?: string;
  at?: number;
}

const DEFAULT_LIMIT = 20;

function ownerClause(ownerUserId: string | null): { sql: string; params: (string | number)[] } {
  return ownerUserId === null
    ? { sql: "scope = 'platform'", params: [] }
    : { sql: "scope = 'user' AND owner_user_id = ?", params: [ownerUserId] };
}

function vecText(clean: { name: string; tags: string[]; description: string; whenToUse: string; body: string }): string {
  return `${clean.name} ${clean.tags.join(' ')} ${clean.description} ${clean.whenToUse} ${clean.body.slice(0, 400)}`;
}

export function toCursor(skill: Skill): string {
  return `${skill.updatedAt}|${skill.id}`;
}

/** `"<updatedAt>|<id>"`, or `null` for "start from the newest". */
export function parseCursor(raw: string | null | undefined): { updatedAt: number; id: string } | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const index = raw.indexOf('|');
  if (index <= 0) return null;
  const updatedAt = Number(raw.slice(0, index));
  const id = raw.slice(index + 1);
  if (!Number.isFinite(updatedAt) || id.length === 0) return null;
  return { updatedAt, id };
}

/**
 * Every row of this owner, archived included: the total, never the quota.
 *
 * The capacity gates read {@link countLiveSkills} instead (spec R2 §4.3); this one stays
 * because "how many rows does this library hold" is still a different question from
 * "how many of them occupy a slot", and the archive makes the two diverge.
 */
export function countSkills(ownerUserId: string | null): number {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM platform_skills WHERE ${owner.sql}`, owner.params);
  return Number(row?.n ?? 0);
}

/**
 * Rows that occupy the live quota: `draft` + `published` (spec R2 §4.3).
 *
 * Archiving a skill stops it from being injected, so it must also stop it from occupying
 * the quota; otherwise the only way to free a slot is a hard delete, which takes the
 * revision history and the attachments with it.
 */
export function countLiveSkills(ownerUserId: string | null): number {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM platform_skills WHERE ${owner.sql} AND status != 'archived'`,
    owner.params,
  );
  return Number(row?.n ?? 0);
}

/** The archive is bounded on its own (spec R2 §4.3): it must never become a landfill. */
export function countArchivedSkills(ownerUserId: string | null): number {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM platform_skills WHERE ${owner.sql} AND status = 'archived'`,
    owner.params,
  );
  return Number(row?.n ?? 0);
}

export function countPinned(ownerUserId: string | null): number {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM platform_skills WHERE ${owner.sql} AND pinned = 1`,
    owner.params,
  );
  return Number(row?.n ?? 0);
}

export function listSkills(
  ownerUserId: string | null,
  options: ListSkillOptions = {},
): { rows: Skill[]; nextCursor: string | null } {
  const owner = ownerClause(ownerUserId);
  const where = [owner.sql];
  const params: (string | number)[] = [...owner.params];
  if (options.status) {
    where.push('status = ?');
    params.push(options.status);
  }
  if (options.enabled !== undefined) {
    where.push('enabled = ?');
    params.push(options.enabled ? 1 : 0);
  }
  if (options.share) {
    where.push('share_state = ?');
    params.push(options.share);
  }
  const q = options.q?.trim().toLowerCase() ?? '';
  if (q.length > 0) {
    where.push('(lower(name) LIKE ? OR lower(slug) LIKE ? OR lower(description) LIKE ? OR lower(tags_json) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const cursor = parseCursor(options.cursor);
  if (cursor) {
    where.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
    params.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
  }
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), 100);
  const rows = queryAll<SkillRow>(
    `SELECT * FROM platform_skills WHERE ${where.join(' AND ')}
     ORDER BY updated_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  ).map(toSkill);
  const page = rows.slice(0, limit);
  const next = rows.length > limit ? toCursor(page[page.length - 1] as Skill) : null;
  return { rows: page, nextCursor: next };
}

export function getSkill(ownerUserId: string | null, id: string): Skill | null {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<SkillRow>(
    `SELECT * FROM platform_skills WHERE id = ? AND ${owner.sql}`,
    [id, ...owner.params],
  );
  return row ? toSkill(row) : null;
}

/** Unscoped lookup: only for the share-link reader and the adopt path, which check first. */
export function getSkillAnyScope(id: string): Skill | null {
  const row = queryOne<SkillRow>('SELECT * FROM platform_skills WHERE id = ?', [id]);
  return row ? toSkill(row) : null;
}

export function findBySlug(ownerUserId: string | null, slug: string): Skill | null {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<SkillRow>(
    `SELECT * FROM platform_skills WHERE slug = ? COLLATE NOCASE AND ${owner.sql}`,
    [slug, ...owner.params],
  );
  return row ? toSkill(row) : null;
}

/**
 * The live row of this library with exactly this content fingerprint, if any.
 *
 * Slug uniqueness is enforced by an index; content uniqueness is not, because two skills may
 * legitimately share a body under different names. It exists for the promotion path, where the
 * content comes from a gene the member may already have written by hand (spec E §4.5.2-7).
 */
export function findByFingerprint(ownerUserId: string | null, fingerprint: string): Skill | null {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<SkillRow>(
    `SELECT * FROM platform_skills WHERE fingerprint = ? AND ${owner.sql} AND status != 'archived'
      ORDER BY updated_at DESC LIMIT 1`,
    [fingerprint, ...owner.params],
  );
  return row ? toSkill(row) : null;
}

function assertSlugFree(ownerUserId: string | null, slug: string, exceptId: string | null): void {
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ id: string }>(
    `SELECT id FROM platform_skills WHERE slug = ? COLLATE NOCASE AND ${owner.sql}`,
    [slug, ...owner.params],
  );
  if (row && row.id !== exceptId) {
    throw skillConflictError(`slug "${slug}" is already taken in this library`, { slug });
  }
}

/**
 * Personal 100 / platform 300 live rows (spec SK 7.7, narrowed by R2 §4.3).
 *
 * `details.kind` distinguishes the two capacity errors the console must explain
 * ("live" here, "archived" in {@link assertArchivedBudget}); `skillLimitError` already
 * carries details, so the error catalogue stays at eleven codes.
 */
export function assertCapacity(ownerUserId: string | null): void {
  const cap = ownerUserId === null ? SKILL_LIMITS.platformCap : SKILL_LIMITS.perUserCap;
  if (countLiveSkills(ownerUserId) >= cap) {
    throw skillLimitError(`this library is limited to ${cap} live skills; archive or delete one`, {
      kind: 'live',
      cap,
    });
  }
}

/**
 * The archive has its own ceiling (spec R2 §4.3).
 *
 * Only a *new* archive is refused: an existing library that already holds more archived rows
 * than the cap keeps working, so an upgrade never invalidates data the member can still see.
 */
export function assertArchivedBudget(ownerUserId: string | null): void {
  const cap = ownerUserId === null ? SKILL_LIMITS.platformArchivedCap : SKILL_LIMITS.archivedCap;
  if (countArchivedSkills(ownerUserId) >= cap) {
    throw skillLimitError(`the archive is limited to ${cap} skills; delete one to archive another`, {
      kind: 'archived',
      cap,
    });
  }
}

function assertPinnedBudget(ownerUserId: string | null, pinned: boolean, exceptId: string | null): void {
  if (!pinned) return;
  const owner = ownerClause(ownerUserId);
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM platform_skills WHERE ${owner.sql} AND pinned = 1 AND id != ?`,
    [...owner.params, exceptId ?? ''],
  );
  if (Number(row?.n ?? 0) >= SKILL_LIMITS.pinnedMax) {
    throw skillLimitError(`at most ${SKILL_LIMITS.pinnedMax} skills may be pinned`);
  }
}

const INSERT_SQL = `INSERT INTO platform_skills
  (id, scope, owner_user_id, slug, name, description, when_to_use, body, frontmatter_json, license,
   status, enabled, pinned, share_state, tags_json, models_json, tiers_json, source, source_url,
   revision, fingerprint, vec, bytes, served_count, fetched_count, created_by, created_at, updated_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, 'none', ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, 0, ?, ?, ?)`;

export function insertSkill(
  ownerUserId: string | null,
  actorId: string,
  clean: CleanSkill,
  now: number = Date.now(),
): Skill {
  // Capacity is asserted here, not by the callers: the bundle import and the web-import apply
  // both write through this function, so a caller-side check would miss them (spec SK 7.7).
  //
  // The transaction is not about concurrency - `node:sqlite` is synchronous and this function
  // never awaits, so no window can interleave. It is about crash atomicity and future shape:
  // the assertions and the INSERT must read and write the same state (spec R2 §4.3-4).
  return withTransaction(() => insertSkillRow(ownerUserId, actorId, clean, now));
}

function insertSkillRow(
  ownerUserId: string | null,
  actorId: string,
  clean: CleanSkill,
  now: number,
): Skill {
  assertCapacity(ownerUserId);
  assertSlugFree(ownerUserId, clean.slug, null);
  assertPinnedBudget(ownerUserId, clean.pinned, null);
  const id = newId('sk');
  execute(INSERT_SQL, [
    id,
    ownerUserId === null ? 'platform' : 'user',
    ownerUserId,
    clean.slug,
    clean.name,
    clean.description,
    clean.whenToUse,
    clean.body,
    JSON.stringify(clean.frontmatter ?? {}),
    clean.license,
    clean.enabled ? 1 : 0,
    clean.pinned ? 1 : 0,
    JSON.stringify(clean.tags),
    clean.models === null ? null : JSON.stringify(clean.models),
    clean.tiers === null ? null : JSON.stringify(clean.tiers),
    clean.source,
    clean.sourceUrl,
    clean.fingerprint,
    encodeVec(embed(vecText(clean))),
    clean.bytes,
    actorId,
    now,
    now,
  ]);
  const created = getSkillAnyScope(id);
  if (!created) throw new Error('the skill row vanished after insert');
  return created;
}

export function updateSkillRow(
  ownerUserId: string | null,
  id: string,
  clean: CleanSkill,
  now: number = Date.now(),
): Skill {
  assertSlugFree(ownerUserId, clean.slug, id);
  assertPinnedBudget(ownerUserId, clean.pinned, id);
  const owner = ownerClause(ownerUserId);
  const changed = execute(
    `UPDATE platform_skills SET slug = ?, name = ?, description = ?, when_to_use = ?, body = ?,
       license = ?, tags_json = ?, models_json = ?, tiers_json = ?, enabled = ?, pinned = ?,
       fingerprint = ?, vec = ?,
       bytes = length(cast(? AS blob)) + ifnull(
         (SELECT SUM(bytes) FROM skill_files WHERE skill_id = platform_skills.id), 0),
       updated_at = ?
     WHERE id = ? AND ${owner.sql}`,
    [
      clean.slug,
      clean.name,
      clean.description,
      clean.whenToUse,
      clean.body,
      clean.license,
      JSON.stringify(clean.tags),
      clean.models === null ? null : JSON.stringify(clean.models),
      clean.tiers === null ? null : JSON.stringify(clean.tiers),
      clean.enabled ? 1 : 0,
      clean.pinned ? 1 : 0,
      clean.fingerprint,
      encodeVec(embed(vecText(clean))),
      clean.body,
      now,
      id,
      ...owner.params,
    ],
  );
  if (changed.changes === 0) throw skillMissing(id);
  return getSkillAnyScope(id) as Skill;
}

function skillMissing(id: string): SkillError {
  return skillNotFoundError();
}

export function setSkillFlags(
  ownerUserId: string | null,
  id: string,
  patch: { enabled?: boolean; pinned?: boolean },
  now: number = Date.now(),
): Skill {
  const current = getSkill(ownerUserId, id);
  if (!current) throw skillMissing(id);
  if (patch.pinned === true) assertPinnedBudget(ownerUserId, true, id);
  const enabled = patch.enabled ?? current.enabled;
  const pinned = patch.pinned ?? current.pinned;
  const owner = ownerClause(ownerUserId);
  execute(`UPDATE platform_skills SET enabled = ?, pinned = ?, updated_at = ? WHERE id = ? AND ${owner.sql}`, [
    enabled ? 1 : 0,
    pinned ? 1 : 0,
    now,
    id,
    ...owner.params,
  ]);
  return getSkillAnyScope(id) as Skill;
}

/** Only `published` may be injected or served; `archived` keeps history and stops both. */
export function setSkillState(
  ownerUserId: string | null,
  id: string,
  status: SkillStatus,
  actorId: string,
  now: number = Date.now(),
): Skill {
  const current = getSkill(ownerUserId, id);
  if (!current) throw skillMissing(id);
  const owner = ownerClause(ownerUserId);
  const publishedAt = status === 'published' ? current.publishedAt ?? now : current.publishedAt;
  const publishedBy = status === 'published' ? actorId : current.publishedBy;
  execute(
    `UPDATE platform_skills SET status = ?, published_at = ?, published_by = ?, archived_at = ?,
       updated_at = ?, share_state = CASE WHEN ? = 'archived' THEN 'none' ELSE share_state END
     WHERE id = ? AND ${owner.sql}`,
    [
      status,
      publishedAt,
      publishedBy,
      status === 'archived' ? now : null,
      now,
      status,
      id,
      ...owner.params,
    ],
  );
  return getSkillAnyScope(id) as Skill;
}

export function setShareState(
  ownerUserId: string | null,
  id: string,
  state: 'none' | 'offered' | 'adopted' | 'rejected',
  now: number = Date.now(),
): Skill {
  const owner = ownerClause(ownerUserId);
  const changed = execute(
    `UPDATE platform_skills SET share_state = ?, updated_at = ? WHERE id = ? AND ${owner.sql}`,
    [state, now, id, ...owner.params],
  );
  // A foreign id matches no row; without this check the caller would receive somebody else's
  // skill as if its own write had succeeded (invariant 4.3-4: one 404 covers both cases).
  if (changed.changes === 0) throw skillMissing(id);
  return getSkill(ownerUserId, id) as Skill;
}

export function deleteSkillRow(ownerUserId: string | null, id: string): Skill {
  const current = getSkill(ownerUserId, id);
  if (!current) throw skillMissing(id);
  withTransaction(() => {
    const owner = ownerClause(ownerUserId);
    execute(`DELETE FROM platform_skills WHERE id = ? AND ${owner.sql}`, [id, ...owner.params]);
  });
  return current;
}

export function bumpFetched(id: string): void {
  execute('UPDATE platform_skills SET fetched_count = fetched_count + 1 WHERE id = ?', [id]);
}

/* ---- attribution traces (spec E §4.1.1) --------------------------------------------- */

export interface SkillFetchEventInput {
  at: number;
  skillId: string;
  apiKeyId: string | null;
  /** The answer was a `304`: the client already had the text, so the pull carries less signal. */
  etagHit: boolean;
}

/**
 * One buffered trace of a full-text pull. The rollup reads these to decide whether a delivered
 * card was escalated; nothing else ever reads them, and they are deleted after three days.
 */
export function insertSkillFetchEvent(event: SkillFetchEventInput): void {
  execute(
    'INSERT INTO skill_fetch_events (id, at, skill_id, api_key_id, etag_hit) VALUES (?, ?, ?, ?, ?)',
    [newId('skfe'), Math.trunc(event.at), event.skillId, event.apiKeyId, event.etagHit ? 1 : 0],
  );
}

/** Traces currently stored, optionally for one skill (`null` = every skill). */
export function countSkillFetchEvents(skillId: string | null = null): number {
  const row =
    skillId === null
      ? queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM skill_fetch_events')
      : queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM skill_fetch_events WHERE skill_id = ?', [
          skillId,
        ]);
  return Number(row?.n ?? 0);
}

/**
 * Drop traces older than `days`.
 *
 * This is the shortest retention in the library on purpose: the table stores an `api_key_id`,
 * and a 30-minute attribution window needs nothing older than a few days (L-E-4). It runs
 * **after** the outcome rollup inside the maintenance beat, never before (spec E R-08).
 */
export function pruneSkillFetchEvents(days: number, now: number = Date.now()): number {
  return execute('DELETE FROM skill_fetch_events WHERE at < ?', [now - days * 86_400_000]).changes;
}

/* ---- human verdicts (spec E §4.2.2) -------------------------------------------------- */

/**
 * `helped_count` / `misleading_count` + 1.
 *
 * `updated_at` is deliberately untouched: a verdict is not an edit, and bumping it would let a
 * noisy rater reorder everybody's "recently updated" list.
 */
export function bumpSkillFeedback(id: string, column: 'helped_count' | 'misleading_count'): void {
  execute(`UPDATE platform_skills SET ${column} = ${column} + 1 WHERE id = ?`, [id]);
}

/**
 * Put a skill into "needs review", optionally dropping its pin.
 *
 * Dropping the pin is the whole automatic consequence: the selector never reads the flag, so a
 * flagged skill still serves everybody (spec E §4.2.3 - a safety boundary, not a product taste).
 */
export function flagSkillForReview(id: string, options: { unpin: boolean }): void {
  execute(
    `UPDATE platform_skills SET needs_review = 1${options.unpin ? ', pinned = 0' : ''} WHERE id = ?`,
    [id],
  );
}

/**
 * The flag's two-way exit (spec E R-03).
 *
 * @returns true only when the flag really changed, so the caller writes exactly one event and
 *   nothing pretends to have happened when it did not
 */
export function clearNeedsReview(id: string): boolean {
  return (
    execute('UPDATE platform_skills SET needs_review = 0 WHERE id = ? AND needs_review = 1', [id])
      .changes > 0
  );
}

/**
 * How many verdicts this actor already left on this skill today.
 *
 * A JSON-expression scan, honestly: both actor columns live inside `skill_events.detail`, and
 * materialising them is the right fix *if* the volume ever justifies it (L-E-8). The scan is
 * narrowed twice - by `(skill_id, kind)` and by the day - so it stays tiny, and an empty actor
 * id is skipped instead of matching every anonymous row.
 */
export function countFeedbackToday(
  skillId: string,
  actorKeyId: string,
  actorUserId: string,
  since: number,
): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM skill_events
      WHERE skill_id = ? AND kind = 'feedback' AND at >= ?
        AND ((? <> '' AND coalesce(json_extract(detail, '$.keyId'), '') = ?)
          OR (? <> '' AND coalesce(json_extract(detail, '$.userId'), '') = ?))`,
    [skillId, since, actorKeyId, actorKeyId, actorUserId, actorUserId],
  );
  return Number(row?.n ?? 0);
}

export function insertSkillEvent(event: SkillEventInput): void {
  execute(
    `INSERT INTO skill_events (id, at, skill_id, slug, scope, kind, status, actor_user_id, actor_role, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId('skev'),
      event.at ?? Date.now(),
      event.skillId,
      event.slug,
      event.scope,
      event.kind,
      event.status ?? null,
      event.actorUserId ?? null,
      event.actorRole ?? null,
      event.detail ?? '',
    ],
  );
}

export interface SkillEventRow {
  id: string;
  at: number;
  skill_id: string | null;
  slug: string | null;
  scope: string | null;
  kind: string;
  status: string | null;
  actor_user_id: string | null;
  actor_role: string | null;
  detail: string;
}

/** The newest rejection reason of one skill, for the member's drawer (spec R2 §4.5-g). */
export function latestReviewEvent(skillId: string): { detail: string; at: number } | null {
  const row = queryOne<{ detail: string; at: number }>(
    `SELECT detail, at FROM skill_events
      WHERE skill_id = ? AND kind = 'reject'
      ORDER BY at DESC LIMIT 1`,
    [skillId],
  );
  return row ? { detail: row.detail, at: Number(row.at) } : null;
}

/**
 * Drop audit events older than the retention window (spec R2 §4.6-a).
 *
 * `skill_events` has no foreign key on purpose - an audit trail outlives the row it
 * describes - so nothing else will ever delete these; without this the table grows without
 * bound on a library that is merely edited.
 */
export function pruneSkillEvents(days: number, now: number = Date.now()): number {
  return execute('DELETE FROM skill_events WHERE at < ?', [now - days * 86_400_000]).changes;
}

export function listSkillEvents(skillId: string, limit = 20): SkillEventRow[] {
  return queryAll<SkillEventRow>('SELECT * FROM skill_events WHERE skill_id = ? ORDER BY at DESC LIMIT ?', [
    skillId,
    limit,
  ]);
}

/** Migration assertion helper (maintenance §12.3): orphans are impossible while FKs are on. */
export function countOrphanRows(): number {
  const files = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM skill_files WHERE skill_id NOT IN (SELECT id FROM platform_skills)',
  );
  const revisions = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM skill_revisions WHERE skill_id NOT IN (SELECT id FROM platform_skills)',
  );
  return Number(files?.n ?? 0) + Number(revisions?.n ?? 0);
}

export type { SkillRevisionRow };
