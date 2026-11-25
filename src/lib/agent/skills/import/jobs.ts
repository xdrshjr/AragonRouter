/**
 * Import jobs (spec SK 5.9): one row per URL a member asked to import, run after the response
 * so closing the page loses nothing. A failure refunds the day's fast-model quota; only a
 * success records tokens. The snapshot is taken once and never refreshed.
 */
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { validateRemoteUrl } from '@/lib/media/adapters/url-guard';
import { loadAgentConfig } from '@/lib/agent/config';
import { refundCall, recordTokens, reserveCall } from '@/lib/agent/usage';
import { SKILL_LIMITS } from '@/lib/agent/limits';
import { newId } from '@/lib/agent/skills/ids';
import {
  skillConflictError,
  skillLimitError,
  skillNotFoundError,
  skillValidationError,
} from '@/lib/agent/skills/errors';
import { validateSkillInput } from '@/lib/agent/skills/validate';
import { parseJson, type SkillImportJobRow } from '@/lib/agent/skills/rows';
import { toSkillImportDto, type SkillImportDto } from '@/lib/agent/skills/dto';
import { insertSkill } from '@/lib/agent/skills/repository';
import { refreshSkillFromImport, type SkillActor } from '@/lib/agent/skills/service';
import { invalidateForSkill } from '@/lib/agent/skills/cache';
import { writeRevision } from '@/lib/agent/skills/revisions';
import type {
  Skill,
  SkillDraft,
  SkillImportErrorCode,
  SkillImportJob,
  SkillImportStatus,
} from '@/lib/agent/skills/types';

const STATUSES: readonly SkillImportStatus[] = [
  'queued',
  'fetching',
  'compiling',
  'succeeded',
  'failed',
  'cancelled',
];

function toJob(row: SkillImportJobRow): SkillImportJob {
  const status = (STATUSES as readonly string[]).includes(row.status)
    ? (row.status as SkillImportStatus)
    : 'failed';
  return {
    id: row.id,
    userId: row.user_id,
    url: row.url,
    urlHost: row.url_host,
    status,
    sourceChars: Number(row.source_chars),
    fetchedBytes: Number(row.fetched_bytes),
    contentType: row.content_type,
    draft: parseJson<SkillDraft | null>(row.draft_json, null),
    modelLabel: row.model_label,
    inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
    errorCode: (row.error_code as SkillImportErrorCode | null) ?? null,
    errorMessage: row.error_message,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    appliedSkillId: row.applied_skill_id ?? null,
  };
}

function getRow(id: string): SkillImportJobRow | null {
  return queryOne<SkillImportJobRow>('SELECT * FROM skill_import_jobs WHERE id = ?', [id]) ?? null;
}

export function getImportJob(userId: string, id: string): SkillImportJob | null {
  const row = queryOne<SkillImportJobRow>('SELECT * FROM skill_import_jobs WHERE id = ? AND user_id = ?', [
    id,
    userId,
  ]);
  return row ? toJob(row) : null;
}

export function getImportJobAnyScope(id: string): SkillImportJob | null {
  const row = getRow(id);
  return row ? toJob(row) : null;
}

export function listImportJobs(userId: string, limit = 20): SkillImportDto[] {
  return queryAll<SkillImportJobRow>(
    'SELECT * FROM skill_import_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, Math.min(Math.max(limit, 1), 20)],
  ).map((row) => toSkillImportDto(toJob(row)));
}

/** Origin + path only: a presigned URL keeps its token in the query, and rows live 30 days. */
export function safeStoredUrl(raw: string): { url: string; host: string } {
  const parsed = new URL(raw);
  return { url: `${parsed.origin}${parsed.pathname}`, host: parsed.host };
}

function inFlightCount(userId: string): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM skill_import_jobs
      WHERE user_id = ? AND status IN ('queued', 'fetching', 'compiling')`,
    [userId],
  );
  return Number(row?.n ?? 0);
}

function todayImportCount(userId: string, now: number): number {
  const since = new Date(now).toISOString().slice(0, 10);
  const row = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM skill_import_jobs WHERE user_id = ? AND created_at >= ?',
    [userId, Date.parse(`${since}T00:00:00.000Z`)],
  );
  return Number(row?.n ?? 0);
}

export interface CreatedImport {
  job: SkillImportDto;
}

/**
 * Which live jobs actually took one fast-model call from today's allowance.
 *
 * `refundCall` decrements whatever the day's counter holds, so refunding a job that never
 * reserved would hand back a call that reflection or learning is using, letting those exceed
 * their own cap. The set lives in the same process as the import queue (L-SK-6): a crash
 * loses the note and that day keeps one charged call - the safe direction, because no other
 * member's or feature's allowance moves.
 */
const reservedJobs = new Set<string>();

/** Give the reservation back exactly once, and only if this job really took one. */
function refundIfReserved(id: string, userId: string, now: number): void {
  if (!reservedJobs.delete(id)) return;
  refundCall(userId, 'fast', now);
}

/** A job that ends (in any way) must stop being refundable. */
function forgetReservation(id: string): void {
  reservedJobs.delete(id);
}

/**
 * Validate the URL, charge the day's fast-model quota and queue the job.
 *
 * @throws SkillError `SKILL_URL_REJECTED` for a URL the SSRF rules refuse,
 *   `SKILL_LIMIT_REACHED` when the member already has imports running, used the day up, or
 *   has no fast-model calls left (the compile step cannot run without one)
 */
export function createImportJob(userId: string, rawUrl: string, now: number = Date.now()): CreatedImport {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    throw skillConflictUrl('url must be an absolute http(s) address');
  }
  try {
    validateRemoteUrl(trimmed, { allowPrivate: false, source: 'client', field: 'url' });
  } catch {
    throw skillConflictUrl('that address is not allowed');
  }
  if (inFlightCount(userId) >= SKILL_LIMITS.importInFlightPerUser) {
    throw skillConflictError('two imports are already running; wait for one to finish');
  }
  if (todayImportCount(userId, now) >= SKILL_LIMITS.importPerUserPerDay) {
    throw skillConflictError(`at most ${SKILL_LIMITS.importPerUserPerDay} imports per day`);
  }
  const stored = safeStoredUrl(trimmed);
  const id = newId('skimp');
  // Reserve before the row exists: a job that could never compile must not be created, or the
  // member waits for a failure that was already knowable (spec SK AC-SK-23).
  if (loadAgentConfig().quotas.fastCallsPerUserPerDay > 0) {
    if (!reserveCall(userId, 'fast', loadAgentConfig().quotas.fastCallsPerUserPerDay, now)) {
      throw skillLimitError("the day's fast-model calls are used up; try again tomorrow");
    }
    reservedJobs.add(id);
  }
  execute(
    `INSERT INTO skill_import_jobs
       (id, user_id, url, url_host, status, source_chars, fetched_bytes, content_type, draft_json,
        model_label, input_tokens, output_tokens, error_code, error_message, created_at, updated_at,
        finished_at)
     VALUES (?, ?, ?, ?, 'queued', 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL)`,
    [id, userId, stored.url, stored.host, now, now],
  );
  const job = getImportJobAnyScope(id);
  if (!job) throw skillNotFoundError('import job');
  return { job: toSkillImportDto(job) };
}

function skillConflictUrl(message: string): Error {
  return skillValidationError('url', message);
}

export function setJobStatus(
  id: string,
  status: SkillImportStatus,
  patch: {
    sourceChars?: number;
    fetchedBytes?: number;
    contentType?: string | null;
    draft?: SkillDraft | null;
    modelLabel?: string | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    errorCode?: SkillImportErrorCode | null;
    errorMessage?: string | null;
  } = {},
  now: number = Date.now(),
): void {
  const terminal = status === 'succeeded' || status === 'failed' || status === 'cancelled';
  // `coalesce(?, col)` on every patched column: a partial write (a cancel, or the transition to
  // `fetching`) must never erase what an earlier step already recorded.
  execute(
    `UPDATE skill_import_jobs SET status = ?, source_chars = ifnull(?, source_chars),
       fetched_bytes = ifnull(?, fetched_bytes), content_type = coalesce(?, content_type),
       draft_json = coalesce(?, draft_json), model_label = coalesce(?, model_label),
       input_tokens = coalesce(?, input_tokens), output_tokens = coalesce(?, output_tokens),
       error_code = coalesce(?, error_code), error_message = coalesce(?, error_message),
       updated_at = ?, finished_at = ?
     WHERE id = ?`,
    [
      status,
      patch.sourceChars ?? null,
      patch.fetchedBytes ?? null,
      patch.contentType ?? null,
      patch.draft === undefined || patch.draft === null ? null : JSON.stringify(patch.draft),
      patch.modelLabel ?? null,
      patch.inputTokens ?? null,
      patch.outputTokens ?? null,
      patch.errorCode ?? null,
      patch.errorMessage === undefined || patch.errorMessage === null
        ? null
        : patch.errorMessage.slice(0, SKILL_LIMITS.importErrorMax),
      now,
      terminal ? now : null,
      id,
    ],
  );
}

/** Mark a finished job; the quota is refunded whenever this job took a call and never used it. */
export function failJob(
  id: string,
  userId: string,
  code: SkillImportErrorCode,
  message: string,
  now: number = Date.now(),
): void {
  setJobStatus(id, 'failed', { errorCode: code, errorMessage: message }, now);
  refundIfReserved(id, userId, now);
}

export function succeedJob(
  id: string,
  patch: { draft: SkillDraft; modelLabel: string; inputTokens: number | null; outputTokens: number | null; sourceChars: number; fetchedBytes: number; contentType: string },
  userId: string,
  now: number = Date.now(),
): void {
  setJobStatus(id, 'succeeded', patch, now);
  forgetReservation(id);
  recordTokens(userId, 'fast', patch.inputTokens ?? 0, patch.outputTokens ?? 0);
}

export function cancelImportJob(userId: string, id: string, now: number = Date.now()): void {
  const job = getImportJob(userId, id);
  if (!job) throw skillNotFoundError('import job');
  if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
    throw skillConflictError('this import already finished');
  }
  setJobStatus(id, 'cancelled', {}, now);
  // Cancelling before the model ran gives the day's call back (spec SK AC-SK-23).
  refundIfReserved(id, userId, now);
}

/**
 * The member's row that already holds this URL as an imported skill, if any.
 *
 * A SQL lookup rather than a page of `listSkills`: the member may own more rows than one page,
 * and "already applied" must not depend on where the previous skill happens to sort.
 */
function importedSkillOf(userId: string, url: string): { id: string; slug: string } | null {
  const row = queryOne<{ id: string; slug: string }>(
    `SELECT id, slug FROM platform_skills
      WHERE owner_user_id = ? AND source = 'url' AND source_url = ?
      ORDER BY created_at ASC LIMIT 1`,
    [userId, url],
  );
  return row ? { id: row.id, slug: row.slug } : null;
}

/** Which skill this job produced; the per-task idempotence key (R2-16). */
function markApplied(jobId: string, skillId: string, now: number): void {
  execute('UPDATE skill_import_jobs SET applied_skill_id = ?, updated_at = ? WHERE id = ?', [
    skillId,
    now,
    jobId,
  ]);
}

/** `create` writes a new row; `refresh` rewrites the one an earlier import of the page made. */
export type ImportApplyMode = 'create' | 'refresh';

export interface ImportApplyResult {
  skillId: string;
  /** What actually happened: a `refresh` whose target is gone degrades to `create`. */
  mode: ImportApplyMode;
}

export interface ImportApplyPatch {
  slug?: string;
  name?: string;
  mode?: ImportApplyMode;
}

/**
 * Turn a finished job's draft into a real `draft` skill, or refresh the one it already made.
 *
 * The idempotence key is the *task*, not the URL (R2-16): a job that has been applied cannot be
 * applied again in `create` mode, and the row remembers which skill it produced. `refresh` is
 * what makes "import the same page again to pick up its new content" reachable at all - it
 * rewrites the existing row through `refreshSkillFromImport`, so the old text becomes a
 * revertible version instead of being overwritten in place.
 *
 * @throws SkillError `SKILL_NOT_FOUND` for a foreign job, `SKILL_CONFLICT` when the job is
 *   unfinished, already applied in `create` mode, or when another skill already owns this URL
 */
export function applyImportJob(
  userId: string,
  id: string,
  patch: ImportApplyPatch = {},
  now: number = Date.now(),
): ImportApplyResult {
  const job = getImportJob(userId, id);
  if (!job) throw skillNotFoundError('import job');
  if (job.status !== 'succeeded' || !job.draft) throw skillConflictError('this import has no draft yet');
  const mode = patch.mode ?? 'create';
  if (mode === 'create' && job.appliedSkillId !== null) {
    throw skillConflictError('this import was already applied');
  }
  return withTransaction(() => applyInTransaction(userId, job, patch, mode, now));
}

function applyInTransaction(
  userId: string,
  job: SkillImportJob,
  patch: ImportApplyPatch,
  mode: ImportApplyMode,
  now: number,
): ImportApplyResult {
  const draft = job.draft;
  if (!draft) throw skillConflictError('this import has no draft yet');
  const patchOf = { slug: patch.slug, name: patch.name };
  const target = job.appliedSkillId ?? importedSkillOf(userId, job.url)?.id ?? null;
  if (mode === 'refresh' && target !== null) {
    const actor: SkillActor = { userId, isAdmin: false };
    const refreshed = refreshSkillFromImport(
      actor,
      target,
      draft,
      patchOf,
      `refreshed from ${job.urlHost}`,
    );
    // `null` means the skill was deleted: fall through to create, because the intent is
    // "bring this page's content in", not "update a row that no longer exists".
    if (refreshed) {
      markApplied(job.id, refreshed.id, now);
      return { skillId: refreshed.id, mode: 'refresh' };
    }
  }
  const existing = importedSkillOf(userId, job.url);
  if (existing !== null) {
    throw skillConflictError(
      `a skill imported from this page already exists (${existing.slug}); ` +
        "re-apply with mode='refresh' to update it",
      { slug: existing.slug, skillId: existing.id },
    );
  }
  const skill = oneSkillFromDraft(userId, { url: job.url, draft, patch: patchOf });
  writeRevision(skill, 'import', `imported from ${job.urlHost}`, now);
  invalidateForSkill(skill);
  markApplied(job.id, skill.id, now);
  return { skillId: skill.id, mode: 'create' };
}

/** Restart safety: a job left running by a dead process is marked interrupted. */
export function pruneInterruptedJobs(now: number = Date.now()): number {
  const cutoff = now - 5 * 60_000;
  // The ids are read first so the reservations of exactly those jobs can go back; the UPDATE
  // itself cannot tell who already paid for a call.
  const stale = queryAll<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM skill_import_jobs
      WHERE status IN ('queued', 'fetching', 'compiling') AND updated_at < ?`,
    [cutoff],
  );
  if (stale.length === 0) return 0;
  const changed = execute(
    `UPDATE skill_import_jobs
        SET status = 'failed', error_code = 'interrupted',
            error_message = 'the import was interrupted; run it again',
            updated_at = ?, finished_at = ?
      WHERE status IN ('queued', 'fetching', 'compiling') AND updated_at < ?`,
    [now, now, cutoff],
  ).changes;
  for (const row of stale) refundIfReserved(row.id, row.user_id, now);
  return changed;
}

/** Terminal rows are kept 30 days: enough to answer "what did I import last week". */
export function pruneFinishedJobs(now: number = Date.now()): number {
  return execute(
    `DELETE FROM skill_import_jobs
      WHERE status IN ('succeeded', 'failed', 'cancelled') AND updated_at < ?`,
    [now - 30 * 86_400_000],
  ).changes;
}
function oneSkillFromDraft(
  userId: string,
  input: { url: string; draft: SkillDraft; patch: { slug?: string; name?: string } },
): Skill {
  const { draft } = input;
  const clean = validateSkillInput(
    {
      slug: input.patch.slug ?? draft.slug,
      name: input.patch.name ?? draft.name,
      description: draft.description,
      whenToUse: draft.whenToUse,
      body: draft.body,
      license: draft.license,
      tags: draft.tags,
      source: 'url',
      sourceUrl: input.url,
    },
    // The compiled draft already went through the secret and envelope-tag screens once; the
    // second pass is on the *edited* fields only, so a name the member typed is still checked.
    undefined,
  );
  return insertSkill(userId, userId, clean);
}
