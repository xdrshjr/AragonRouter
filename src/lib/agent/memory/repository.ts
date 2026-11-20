import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { AgentError, conflictError, notFoundError } from '@/lib/agent/errors';
import { memoryIndex } from '@/lib/agent/gene/index-cache';
import { embed, encodeVec } from '@/lib/agent/gene/hashvec';
import { newMemoryId } from '@/lib/agent/ids';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { clampLimit, decodeKeyset, decodeOffset, encodeKeyset, encodeOffset, likePattern } from '@/lib/agent/paging';
import { cleanMemoryInput, type CleanMemory, type MemoryInput } from '@/lib/agent/memory/validate';
import type {
  LearnSignalKind,
  MemoryLoad,
  MemoryNote,
  MemorySource,
  MemoryStatus,
  ScopeKind,
} from '@/lib/agent/types';

interface MemoryRow {
  id: string;
  user_id: string;
  scope_kind: ScopeKind;
  scope_key: string | null;
  title: string;
  summary: string;
  summary_derived: number;
  body: string;
  tags_json: string;
  load: MemoryLoad;
  enabled: number;
  status: MemoryStatus;
  source: MemorySource;
  fingerprint: string;
  vec: string | null;
  served_count: number;
  last_served_at: number | null;
  why: string | null;
  signal: LearnSignalKind | null;
  created_at: number;
  updated_at: number;
}

export type { MemoryRow };

function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

export function toMemory(row: MemoryRow): MemoryNote {
  return {
    id: row.id,
    userId: row.user_id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    title: row.title,
    summary: row.summary,
    summaryDerived: Number(row.summary_derived) === 1,
    body: row.body,
    tags: parseTags(row.tags_json),
    load: row.load,
    enabled: Number(row.enabled) === 1,
    status: row.status,
    source: row.source,
    fingerprint: row.fingerprint,
    stats: {
      served: Number(row.served_count),
      lastServedAt: row.last_served_at === null ? null : Number(row.last_served_at),
    },
    why: row.why,
    signal: row.signal,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function vecOf(clean: CleanMemory): string {
  return encodeVec(embed(`${clean.title} ${clean.summary} ${clean.tags.join(' ')} ${clean.body}`));
}

export interface MemoryIdentity {
  scopeKind: ScopeKind;
  scopeKey: string | null;
  fingerprint: string;
}

/** The live (active or pending) memory with this identity, if any. */
export function findLiveMemory(userId: string, identity: MemoryIdentity, excludeId?: string): MemoryNote | null {
  const row = queryOne<MemoryRow>(
    `SELECT * FROM agent_memories WHERE user_id = ? AND scope_kind = ? AND ifnull(scope_key, '') = ?
       AND fingerprint = ? AND status IN ('active', 'pending') AND id != ?`,
    [userId, identity.scopeKind, identity.scopeKey ?? '', identity.fingerprint, excludeId ?? ''],
  );
  return row ? toMemory(row) : null;
}

export function isMemoryTombstoned(userId: string, identity: MemoryIdentity, since: number): boolean {
  return (
    queryOne<{ id: string }>(
      `SELECT id FROM agent_memories WHERE user_id = ? AND scope_kind = ? AND ifnull(scope_key, '') = ?
         AND fingerprint = ? AND status = 'rejected' AND updated_at >= ?`,
      [userId, identity.scopeKind, identity.scopeKey ?? '', identity.fingerprint, since],
    ) !== undefined
  );
}

export function countMemories(userId: string, status: MemoryStatus, load?: MemoryLoad): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM agent_memories WHERE user_id = ? AND status = ?${load ? ' AND load = ?' : ''}`,
    load ? [userId, status, load] : [userId, status],
  );
  return Number(row?.n ?? 0);
}

function assertClear(userId: string, clean: CleanMemory, excludeId?: string): void {
  if (findLiveMemory(userId, clean, excludeId)) {
    throw conflictError('a memory with the same text already exists');
  }
}

function assertPinRoom(userId: string, load: MemoryLoad, status: MemoryStatus, excludeId?: string): void {
  if (status !== 'active' || load !== 'pinned') return;
  const row = queryOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM agent_memories WHERE user_id = ? AND status = 'active' AND load = 'pinned' AND id != ?",
    [userId, excludeId ?? ''],
  );
  if (Number(row?.n ?? 0) >= AGENT_LIMITS.pinnedMemoryCap) {
    throw new AgentError('AGENT_LIMIT_REACHED', 'the pinned memory limit is reached', {
      limit: AGENT_LIMITS.pinnedMemoryCap,
    });
  }
}

export interface CreateMemoryContext {
  perUserCap: number;
  now?: number;
  /** Defaults to `active`; the learner passes `pending`. */
  status?: 'active' | 'pending';
}

/** Create a memory. Active rows count against `perUserCap`, pending rows are capped at 50. */
export function createMemory(userId: string, input: MemoryInput, ctx: CreateMemoryContext): MemoryNote {
  const clean = cleanMemoryInput(input);
  const status = ctx.status ?? 'active';
  const now = ctx.now ?? Date.now();
  return withTransaction(() => {
    assertClear(userId, clean);
    assertPinRoom(userId, clean.load, status);
    if (status === 'active' && countMemories(userId, 'active') >= ctx.perUserCap) {
      throw new AgentError('AGENT_LIMIT_REACHED', 'the memory limit is reached', { limit: ctx.perUserCap });
    }
    const id = newMemoryId();
    execute(
      `INSERT INTO agent_memories (id, user_id, scope_kind, scope_key, title, summary, summary_derived,
         body, tags_json, load, enabled, status, source, fingerprint, vec, why, signal, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, userId, clean.scopeKind, clean.scopeKey, clean.title, clean.summary,
        clean.summaryDerived ? 1 : 0, clean.body, JSON.stringify(clean.tags), clean.load,
        clean.enabled ? 1 : 0, status, clean.source, clean.fingerprint, vecOf(clean), clean.why,
        clean.signal, now, now,
      ],
    );
    memoryIndex.bump(userId);
    return getMemoryOrThrow(userId, id);
  });
}

export function getMemory(userId: string, id: string): MemoryNote | null {
  const row = queryOne<MemoryRow>('SELECT * FROM agent_memories WHERE id = ? AND user_id = ?', [id, userId]);
  return row ? toMemory(row) : null;
}

function getMemoryOrThrow(userId: string, id: string): MemoryNote {
  const memory = getMemory(userId, id);
  if (!memory) throw notFoundError('memory');
  return memory;
}

export interface MemoryPatch {
  title?: string;
  summary?: string;
  body?: string;
  tags?: string[];
  load?: MemoryLoad;
  enabled?: boolean;
  scope?: { kind: ScopeKind; keyId?: string | null };
}

/** Edit a memory; a new body recomputes the fingerprint and may clash with another memory. */
export function updateMemory(userId: string, id: string, patch: MemoryPatch, now: number = Date.now()): MemoryNote {
  return withTransaction(() => {
    const current = getMemoryOrThrow(userId, id);
    if (current.status === 'rejected') throw conflictError('a rejected memory cannot be edited');
    const body = patch.body ?? current.body;
    const keepDerived = current.summaryDerived && patch.summary === undefined;
    const clean = cleanMemoryInput({
      title: patch.title ?? current.title,
      summary: patch.summary !== undefined ? patch.summary : keepDerived ? '' : current.summary,
      body,
      tags: patch.tags ?? current.tags,
      load: patch.load ?? current.load,
      enabled: patch.enabled ?? current.enabled,
      scope: patch.scope ?? { kind: current.scopeKind, keyId: current.scopeKey },
      source: current.source,
      why: current.why,
      signal: current.signal,
    });
    assertClear(userId, clean, id);
    assertPinRoom(userId, clean.load, current.status, id);
    execute(
      `UPDATE agent_memories SET scope_kind = ?, scope_key = ?, title = ?, summary = ?, summary_derived = ?,
         body = ?, tags_json = ?, load = ?, enabled = ?, fingerprint = ?, vec = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
      [
        clean.scopeKind, clean.scopeKey, clean.title, clean.summary, clean.summaryDerived ? 1 : 0,
        clean.body, JSON.stringify(clean.tags), clean.load, clean.enabled ? 1 : 0, clean.fingerprint,
        vecOf(clean), now, id, userId,
      ],
    );
    memoryIndex.bump(userId);
    return getMemoryOrThrow(userId, id);
  });
}

export function deleteMemory(userId: string, id: string): void {
  const changes = execute('DELETE FROM agent_memories WHERE id = ? AND user_id = ?', [id, userId]).changes;
  if (changes === 0) throw notFoundError('memory');
  memoryIndex.bump(userId);
}

export interface MemoryStatusContext {
  perUserCap?: number;
  now?: number;
}

/** `pending` becomes `active` (accept) or `rejected` (a 30-day tombstone). Nothing else moves. */
export function setMemoryStatus(
  userId: string,
  id: string,
  to: 'active' | 'rejected',
  ctx: MemoryStatusContext = {},
): MemoryNote {
  const now = ctx.now ?? Date.now();
  return withTransaction(() => {
    const current = getMemoryOrThrow(userId, id);
    if (current.status !== 'pending') throw conflictError(`a ${current.status} memory cannot become ${to}`);
    if (to === 'active') {
      assertPinRoom(userId, current.load, 'active', id);
      if (countMemories(userId, 'active') >= (ctx.perUserCap ?? Number.MAX_SAFE_INTEGER)) {
        throw new AgentError('AGENT_LIMIT_REACHED', 'the memory limit is reached', { limit: ctx.perUserCap });
      }
    }
    execute('UPDATE agent_memories SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?', [to, now, id, userId]);
    memoryIndex.bump(userId);
    return getMemoryOrThrow(userId, id);
  });
}

export interface ListMemoriesOptions {
  status?: MemoryStatus;
  load?: MemoryLoad;
  q?: string;
  limit?: number;
  cursor?: string | null;
  sort?: 'updated' | 'served';
}

export interface MemoryPage {
  rows: MemoryNote[];
  nextCursor: string | null;
}

/** Owner-scoped page, `active` by default (pending rows live in the inbox). */
export function listMemories(userId: string, options: ListMemoriesOptions = {}): MemoryPage {
  const limit = clampLimit(options.limit);
  const where = ['user_id = ?', 'status = ?'];
  const params: (string | number)[] = [userId, options.status ?? 'active'];
  if (options.load) {
    where.push('load = ?');
    params.push(options.load);
  }
  if (options.q?.trim()) {
    const like = likePattern(options.q.trim());
    where.push("(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const served = options.sort === 'served';
  let offset = 0;
  if (served) {
    offset = decodeOffset(options.cursor);
  } else {
    const keyset = decodeKeyset(options.cursor);
    if (keyset) {
      where.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
      params.push(keyset.at, keyset.at, keyset.id);
    }
  }
  const order = served ? 'served_count DESC, updated_at DESC, id DESC' : 'updated_at DESC, id DESC';
  const rows = queryAll<MemoryRow>(
    `SELECT * FROM agent_memories WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, limit + 1, offset],
  ).map(toMemory);
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const next = !more || !last ? null : served
    ? encodeOffset(offset + limit)
    : encodeKeyset({ at: last.updatedAt, id: last.id });
  return { rows: page, nextCursor: next };
}

export function countMemoriesByStatus(userId: string): { active: number; pending: number } {
  return { active: countMemories(userId, 'active'), pending: countMemories(userId, 'pending') };
}

/** Active, enabled pinned/auto rows for the retrieval index. */
export function listActiveForIndex(userId: string, cap: number): MemoryRow[] {
  return queryAll<MemoryRow>(
    `SELECT * FROM agent_memories WHERE user_id = ? AND status = 'active' AND enabled = 1
       AND load IN ('pinned', 'auto') ORDER BY updated_at DESC LIMIT ?`,
    [userId, cap],
  );
}

/** Keep the newest `keep` pending rows; returns how many were dropped. */
export function enforcePendingCap(userId: string, keep: number): number {
  const removed = execute(
    `DELETE FROM agent_memories WHERE user_id = ? AND status = 'pending' AND id NOT IN
       (SELECT id FROM agent_memories WHERE user_id = ? AND status = 'pending'
         ORDER BY updated_at DESC, id DESC LIMIT ?)`,
    [userId, userId, keep],
  ).changes;
  if (removed > 0) memoryIndex.bump(userId);
  return removed;
}

export function eraseMemories(userId: string): number {
  const removed = execute('DELETE FROM agent_memories WHERE user_id = ?', [userId]).changes;
  memoryIndex.bump(userId);
  return removed;
}

export function exportMemories(userId: string): MemoryNote[] {
  return queryAll<MemoryRow>(
    "SELECT * FROM agent_memories WHERE user_id = ? AND status IN ('active', 'pending') ORDER BY created_at",
    [userId],
  ).map(toMemory);
}

/** Maintenance: rejected tombstones older than 30 days (all users). */
export function purgeMemoryTombstones(now: number = Date.now()): number {
  return execute("DELETE FROM agent_memories WHERE status = 'rejected' AND updated_at < ?", [
    now - AGENT_LIMITS.tombstoneDays * 86_400_000,
  ]).changes;
}
