/**
 * Reads and writes of `graph_workflows` (spec GW §2.2, §5).
 *
 * Two disciplines this module exists to keep:
 *  - every statement lists its columns explicitly, so a future column cannot leak into a DTO
 *    by accident;
 *  - the owner/scope predicate lives in the SQL `WHERE`, never in a JavaScript filter over
 *    rows. Filtering in memory is how a private graph of one member ends up in another
 *    member's candidate set (AC-GW-10, AC-GW-21), and it is invisible in review.
 */
import { execute, queryAll, queryOne, type SqliteValue } from '@/lib/db';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import type {
  GraphDefinition,
  GraphScope,
  GraphStatus,
  GraphWorkflow,
} from '@/lib/agent/graph/types';

export const GRAPH_COLUMNS =
  'id, scope, owner_user_id, slug, name, description, definition_json, status, enabled, pinned, ' +
  'models_json, tiers_json, tags_json, revision, bytes, trigger_count, run_count, completed_count, ' +
  'abandoned_count, last_triggered_at, created_by, published_by, published_at, created_at, ' +
  'updated_at, archived_at';

interface GraphRow {
  id: string;
  scope: GraphScope;
  owner_user_id: string | null;
  slug: string;
  name: string;
  description: string;
  definition_json: string;
  status: GraphStatus;
  enabled: number;
  pinned: number;
  models_json: string | null;
  tiers_json: string | null;
  tags_json: string;
  revision: number;
  bytes: number;
  trigger_count: number;
  run_count: number;
  completed_count: number;
  abandoned_count: number;
  last_triggered_at: number | null;
  created_by: string;
  published_by: string | null;
  published_at: number | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

function parseJsonArray(raw: string | null): string[] {
  if (raw === null || raw.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

/** `models_json` / `tiers_json` are `null` for "all", which is not the same as an empty list. */
function parseNullableArray(raw: string | null): string[] | null {
  return raw === null ? null : parseJsonArray(raw);
}

/** A corrupt `definition_json` reads as a three-node skeleton rather than throwing mid-request. */
function parseDefinition(raw: string): GraphDefinition {
  try {
    const parsed = JSON.parse(raw) as GraphDefinition;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.nodes)) return parsed;
  } catch {
    // fall through to the placeholder
  }
  return { version: 1, entryNodeId: '', nodes: [], edges: [], variables: [] };
}

export function toWorkflow(row: GraphRow): GraphWorkflow {
  return {
    id: row.id,
    scope: row.scope,
    ownerUserId: row.owner_user_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    definition: parseDefinition(row.definition_json),
    status: row.status,
    enabled: Number(row.enabled) === 1,
    pinned: Number(row.pinned) === 1,
    models: parseNullableArray(row.models_json),
    tiers: parseNullableArray(row.tiers_json),
    tags: parseJsonArray(row.tags_json),
    revision: Number(row.revision),
    bytes: Number(row.bytes),
    triggerCount: Number(row.trigger_count),
    runCount: Number(row.run_count),
    completedCount: Number(row.completed_count),
    abandonedCount: Number(row.abandoned_count),
    createdBy: row.created_by,
    publishedBy: row.published_by,
    publishedAt: row.published_at === null ? null : Number(row.published_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: row.archived_at === null ? null : Number(row.archived_at),
    lastTriggeredAt: row.last_triggered_at === null ? null : Number(row.last_triggered_at),
  };
}

export function getWorkflowById(id: string): GraphWorkflow | null {
  const row = queryOne<GraphRow>(`SELECT ${GRAPH_COLUMNS} FROM graph_workflows WHERE id = ?`, [id]);
  return row ? toWorkflow(row) : null;
}

/**
 * The member's own row, in one statement.
 *
 * `owner_user_id = ?` is in the `WHERE`, so somebody else's id and a non-existent id are the
 * same answer - which is how `/api/me/graphs/{id}` avoids being an existence oracle.
 */
export function getMemberWorkflow(id: string, userId: string): GraphWorkflow | null {
  const row = queryOne<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows WHERE id = ? AND owner_user_id = ? AND scope = 'user'`,
    [id, userId],
  );
  return row ? toWorkflow(row) : null;
}

export function getPlatformWorkflow(id: string): GraphWorkflow | null {
  const row = queryOne<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows WHERE id = ? AND scope = 'platform'`,
    [id],
  );
  return row ? toWorkflow(row) : null;
}

/** Any row an administrator may read: both scopes, no owner predicate. */
export function getAnyWorkflow(id: string): GraphWorkflow | null {
  return getWorkflowById(id);
}

export function getWorkflowBySlug(scope: GraphScope, ownerUserId: string | null, slug: string): GraphWorkflow | null {
  const row = queryOne<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows
      WHERE scope = ? AND ifnull(owner_user_id, '') = ? AND slug = ? COLLATE NOCASE`,
    [scope, ownerUserId ?? '', slug],
  );
  return row ? toWorkflow(row) : null;
}

export interface ListFilters {
  search?: string;
  status?: GraphStatus;
  enabled?: boolean;
  limit?: number;
  cursor?: string | null;
}

export interface ListPage {
  rows: GraphWorkflow[];
  nextCursor: string | null;
  total: number;
}

function likePattern(search: string): string {
  return `%${search.replace(/[%_]/g, (match) => `\\${match}`)}%`;
}

function pageLimit(limit: number | undefined): number {
  if (limit === undefined) return 20;
  return Math.min(GRAPH_LIMITS.runRowsMax, Math.max(1, Math.trunc(limit)));
}

/**
 * One page of the caller's own graphs, newest first, keyset-paginated on
 * `(updated_at, id)` so an edit during paging cannot duplicate or skip a row.
 */
export function listMemberWorkflows(userId: string, filters: ListFilters = {}): ListPage {
  const where: string[] = ["scope = 'user'", 'owner_user_id = ?'];
  const params: SqliteValue[] = [userId];
  if (filters.status) {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters.enabled !== undefined) {
    where.push('enabled = ?');
    params.push(filters.enabled ? 1 : 0);
  }
  if (filters.search) {
    where.push('(name LIKE ? ESCAPE \'\\\' OR description LIKE ? ESCAPE \'\\\')');
    params.push(likePattern(filters.search), likePattern(filters.search));
  }
  const clause = where.join(' AND ');
  const total = queryOne<{ n: number }>(
    `SELECT count(*) AS n FROM graph_workflows WHERE ${clause}`,
    params,
  );
  const limit = pageLimit(filters.limit);
  const pagedParams = [...params];
  let keyset = '';
  const cursor = decodeCursor(filters.cursor ?? null);
  if (cursor) {
    keyset = ' AND (updated_at < ? OR (updated_at = ? AND id < ?))';
    pagedParams.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
  }
  const rows = queryAll<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows
      WHERE ${clause}${keyset}
      ORDER BY updated_at DESC, id DESC
      LIMIT ?`,
    [...pagedParams, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ updatedAt: Number(last.updated_at), id: last.id }) : null;
  return { rows: page.map(toWorkflow), nextCursor, total: Number(total?.n ?? 0) };
}

/** The same page for an administrator: every scope, every owner. */
export function listAllWorkflows(filters: ListFilters & { scope?: GraphScope; ownerUserId?: string } = {}): ListPage {
  const where: string[] = ['1 = 1'];
  const params: SqliteValue[] = [];
  if (filters.scope) {
    where.push('scope = ?');
    params.push(filters.scope);
  }
  if (filters.ownerUserId) {
    where.push('owner_user_id = ?');
    params.push(filters.ownerUserId);
  }
  if (filters.status) {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters.enabled !== undefined) {
    where.push('enabled = ?');
    params.push(filters.enabled ? 1 : 0);
  }
  if (filters.search) {
    where.push('(name LIKE ? ESCAPE \'\\\' OR description LIKE ? ESCAPE \'\\\')');
    params.push(likePattern(filters.search), likePattern(filters.search));
  }
  const clause = where.join(' AND ');
  const total = queryOne<{ n: number }>(`SELECT count(*) AS n FROM graph_workflows WHERE ${clause}`, params);
  const limit = pageLimit(filters.limit);
  const pagedParams = [...params];
  let keyset = '';
  const cursor = decodeCursor(filters.cursor ?? null);
  if (cursor) {
    keyset = ' AND (updated_at < ? OR (updated_at = ? AND id < ?))';
    pagedParams.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
  }
  const rows = queryAll<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows
      WHERE ${clause}${keyset}
      ORDER BY updated_at DESC, id DESC
      LIMIT ?`,
    [...pagedParams, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ updatedAt: Number(last.updated_at), id: last.id }) : null;
  return { rows: page.map(toWorkflow), nextCursor, total: Number(total?.n ?? 0) };
}

export interface Cursor {
  updatedAt: number;
  id: string;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(`${cursor.updatedAt}:${cursor.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string | null): Cursor | null {
  if (!raw) return null;
  try {
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const index = text.indexOf(':');
    if (index <= 0) return null;
    const updatedAt = Number(text.slice(0, index));
    const id = text.slice(index + 1);
    if (!Number.isFinite(updatedAt) || id.length === 0) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

export interface CandidateRow {
  id: string;
  name: string;
  scope: GraphScope;
  definition: GraphDefinition;
  revision: number;
}

/**
 * The candidate set of one request (spec GW §2.4).
 *
 * Everything that narrows the set is a SQL predicate: scope (own rows plus platform rows),
 * published+enabled, the model scope and the tier scope. The tier gate is
 * `graph_workflows.tiers_json` and not `agent_tier_grants` - that table's `feature` column has
 * a CHECK that cannot be widened without rebuilding it (R-GW-13). Administrators bypass the
 * matrix everywhere else in this codebase, so they bypass it here too.
 */
export function listCandidates(input: {
  userId: string;
  modelKey: string;
  tier: string;
  isAdmin: boolean;
  limit?: number;
}): CandidateRow[] {
  const params: SqliteValue[] = [input.userId, input.modelKey.toLowerCase(), input.tier];
  const tierClause = input.isAdmin
    ? ''
    : "AND (tiers_json IS NULL OR tiers_json = '[]' OR instr(tiers_json, ?) > 0)";
  const rows = queryAll<{ id: string; name: string; scope: GraphScope; definition_json: string; revision: number }>(
    `SELECT id, name, scope, definition_json, revision FROM graph_workflows
      WHERE status = 'published'
        AND enabled = 1
        AND (scope = 'platform' OR (scope = 'user' AND owner_user_id = ?))
        AND (models_json IS NULL OR models_json = '[]' OR instr(lower(models_json), ?) > 0)
        ${tierClause}
      ORDER BY pinned DESC, updated_at DESC
      LIMIT ?`,
    input.isAdmin
      ? [input.userId, input.modelKey.toLowerCase(), GRAPH_LIMITS.perUserCap + GRAPH_LIMITS.platformCap]
      : [...params, input.limit ?? GRAPH_LIMITS.perUserCap + GRAPH_LIMITS.platformCap],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    scope: row.scope,
    definition: parseDefinition(row.definition_json),
    revision: Number(row.revision),
  }));
}

/** How many rows one owner already holds: the per-user cap, read in the scope it applies to. */
export function countOwnedGraphs(userId: string): number {
  const row = queryOne<{ n: number }>(
    "SELECT count(*) AS n FROM graph_workflows WHERE scope = 'user' AND owner_user_id = ? AND status != 'archived'",
    [userId],
  );
  return Number(row?.n ?? 0);
}

export function countScope(scope: GraphScope): number {
  const row = queryOne<{ n: number }>(
    "SELECT count(*) AS n FROM graph_workflows WHERE scope = ? AND status != 'archived'",
    [scope],
  );
  return Number(row?.n ?? 0);
}

/** Published platform templates, pinned first: what a member may adopt. */
export function listTemplates(limit = 50): GraphWorkflow[] {
  const rows = queryAll<GraphRow>(
    `SELECT ${GRAPH_COLUMNS} FROM graph_workflows
      WHERE scope = 'platform' AND status = 'published' AND enabled = 1
      ORDER BY pinned DESC, updated_at DESC
      LIMIT ?`,
    [limit],
  );
  return rows.map(toWorkflow);
}

/* ---- writes ---------------------------------------------------------------------- */

export interface InsertWorkflow {
  id: string;
  scope: GraphScope;
  ownerUserId: string | null;
  slug: string;
  name: string;
  description: string;
  definitionJson: string;
  models: string[] | null;
  tiers: string[] | null;
  tags: string[];
  bytes: number;
  createdBy: string;
  now: number;
}

export function insertWorkflow(row: InsertWorkflow): void {
  execute(
    `INSERT INTO graph_workflows
       (id, scope, owner_user_id, slug, name, description, definition_json, status, enabled, pinned,
        models_json, tiers_json, tags_json, revision, bytes, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 1, 0, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [
      row.id,
      row.scope,
      row.ownerUserId,
      row.slug,
      row.name,
      row.description,
      row.definitionJson,
      row.models === null ? null : JSON.stringify(row.models),
      row.tiers === null ? null : JSON.stringify(row.tiers),
      JSON.stringify(row.tags),
      row.bytes,
      row.createdBy,
      row.now,
      row.now,
    ],
  );
}

export interface UpdateWorkflow {
  name: string;
  description: string;
  definitionJson: string;
  models: string[] | null;
  tiers: string[] | null;
  tags: string[];
  bytes: number;
  now: number;
}

/**
 * Optimistic-lock write: the `revision` predicate is the whole mechanism (AC-GW-08).
 *
 * Returns the number of changed rows, so the caller decides what a conflict means. A second
 * editor holding a stale revision changes nothing rather than silently overwriting.
 */
export function updateWorkflow(id: string, expectedRevision: number, row: UpdateWorkflow): number {
  return execute(
    `UPDATE graph_workflows
        SET name = ?, description = ?, definition_json = ?, models_json = ?, tiers_json = ?,
            tags_json = ?, bytes = ?, revision = revision + 1, updated_at = ?
      WHERE id = ? AND revision = ?`,
    [
      row.name,
      row.description,
      row.definitionJson,
      row.models === null ? null : JSON.stringify(row.models),
      row.tiers === null ? null : JSON.stringify(row.tiers),
      JSON.stringify(row.tags),
      row.bytes,
      row.now,
      id,
      expectedRevision,
    ],
  ).changes;
}

export function setStatus(
  id: string,
  status: GraphStatus,
  now: number,
  actorUserId: string | null,
): number {
  return execute(
    `UPDATE graph_workflows
        SET status = ?, updated_at = ?,
            published_by = CASE WHEN ? = 'published' THEN ? ELSE published_by END,
            published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
            archived_at = CASE WHEN ? = 'archived' THEN ? ELSE archived_at END
      WHERE id = ?`,
    [status, now, status, actorUserId, status, now, status, now, id],
  ).changes;
}

export function setEnabled(id: string, enabled: boolean, now: number): number {
  return execute('UPDATE graph_workflows SET enabled = ?, updated_at = ? WHERE id = ?', [
    enabled ? 1 : 0,
    now,
    id,
  ]).changes;
}

export function setPinned(id: string, pinned: boolean, now: number): number {
  return execute('UPDATE graph_workflows SET pinned = ?, updated_at = ? WHERE id = ?', [
    pinned ? 1 : 0,
    now,
    id,
  ]).changes;
}

export function deleteWorkflow(id: string): number {
  return execute('DELETE FROM graph_workflows WHERE id = ?', [id]).changes;
}

export function setTriggerCount(id: string, count: number, now: number): void {
  execute('UPDATE graph_workflows SET trigger_count = ?, updated_at = ? WHERE id = ?', [count, now, id]);
}

/** Aggregate counters the list page shows; each one is a single increment, never a scan. */
export function bumpRunCounter(id: string, kind: 'run' | 'completed' | 'abandoned', now: number): void {
  const column = kind === 'run' ? 'run_count' : kind === 'completed' ? 'completed_count' : 'abandoned_count';
  execute(
    `UPDATE graph_workflows
        SET ${column} = ${column} + 1,
            last_triggered_at = CASE WHEN ? = 'run' THEN ? ELSE last_triggered_at END
      WHERE id = ?`,
    kind === 'run' ? [kind, now, id] : [kind, now, id],
  );
}

/** Members whose data is being erased lose their graphs through the FK cascade. */
export function countForUser(userId: string): number {
  const row = queryOne<{ n: number }>('SELECT count(*) AS n FROM graph_workflows WHERE owner_user_id = ?', [userId]);
  return Number(row?.n ?? 0);
}
