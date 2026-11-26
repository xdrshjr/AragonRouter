/**
 * Version history of a graph (spec GW §5, AC-GW-09).
 *
 * Twenty versions are kept per graph. A restore writes a *new* version rather than rewinding:
 * "what did revision 7 say" and "who rolled back to it, and when" are two different questions,
 * and only an append-only list can answer the second one.
 */
import { execute, queryAll, queryOne } from '@/lib/db';
import { graphNotFound, graphValidationError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { recordEvent } from '@/lib/agent/graph/events';
import { snapshotTriggers } from '@/lib/agent/graph/triggers';
import type { GraphActor, GraphDefinition } from '@/lib/agent/graph/types';

export interface GraphRevision {
  workflowId: string;
  revision: number;
  name: string;
  description: string;
  definition: GraphDefinition;
  actor: GraphActor;
  note: string;
  createdAt: number;
}

interface RevisionRow {
  workflow_id: string;
  revision: number;
  name: string;
  description: string;
  definition_json: string;
  triggers_json: string;
  actor: GraphActor;
  note: string;
  created_at: number;
}

function parseDefinition(raw: string): GraphDefinition {
  try {
    return JSON.parse(raw) as GraphDefinition;
  } catch {
    return { version: 1, entryNodeId: '', nodes: [], edges: [], variables: [] };
  }
}

export interface RevisionSnapshot {
  name: string;
  description: string;
  json: string;
  triggers: { kind: string; value: string; weight: number; enabled: boolean; position: number }[];
}

/** Append one snapshot. Called inside the caller's transaction, never on its own. */
export function writeRevision(
  workflowId: string,
  revision: number,
  snapshot: RevisionSnapshot,
  actor: GraphActor,
  note: string,
  now: number,
): void {
  execute(
    `INSERT INTO graph_revisions
       (workflow_id, revision, name, description, definition_json, triggers_json, actor, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (workflow_id, revision) DO UPDATE SET
       name = excluded.name, description = excluded.description,
       definition_json = excluded.definition_json, triggers_json = excluded.triggers_json,
       actor = excluded.actor, note = excluded.note, created_at = excluded.created_at`,
    [
      workflowId,
      revision,
      snapshot.name,
      snapshot.description,
      snapshot.json,
      JSON.stringify(snapshot.triggers),
      actor,
      note.slice(0, 200),
      now,
    ],
  );
}

export function listRevisions(workflowId: string, limit = GRAPH_LIMITS.revisionKeep): GraphRevision[] {
  const rows = queryAll<RevisionRow>(
    `SELECT workflow_id, revision, name, description, definition_json, triggers_json, actor, note, created_at
       FROM graph_revisions WHERE workflow_id = ? ORDER BY revision DESC LIMIT ?`,
    [workflowId, Math.min(limit, GRAPH_LIMITS.revisionKeep)],
  );
  return rows.map((row) => ({
    workflowId: row.workflow_id,
    revision: Number(row.revision),
    name: row.name,
    description: row.description,
    definition: parseDefinition(row.definition_json),
    actor: row.actor,
    note: row.note,
    createdAt: Number(row.created_at),
  }));
}

export function getRevision(workflowId: string, revision: number): GraphRevision | null {
  const row = queryOne<RevisionRow>(
    `SELECT workflow_id, revision, name, description, definition_json, triggers_json, actor, note, created_at
       FROM graph_revisions WHERE workflow_id = ? AND revision = ?`,
    [workflowId, revision],
  );
  if (!row) return null;
  return {
    workflowId: row.workflow_id,
    revision: Number(row.revision),
    name: row.name,
    description: row.description,
    definition: parseDefinition(row.definition_json),
    actor: row.actor,
    note: row.note,
    createdAt: Number(row.created_at),
  };
}

/** Keep the newest {@link GRAPH_LIMITS.revisionKeep} versions of every graph. */
export function pruneAllRevisions(keep: number = GRAPH_LIMITS.revisionKeep): number {
  return execute(
    `DELETE FROM graph_revisions
      WHERE EXISTS (
        SELECT 1 FROM graph_revisions newer
         WHERE newer.workflow_id = graph_revisions.workflow_id
           AND newer.revision > graph_revisions.revision
        GROUP BY newer.workflow_id
        HAVING count(*) >= ?
      )`,
    [keep],
  ).changes;
}

export function pruneRevisionsOf(workflowId: string, keep: number = GRAPH_LIMITS.revisionKeep): number {
  return execute(
    `DELETE FROM graph_revisions WHERE workflow_id = ? AND revision <= (
       SELECT ifnull(max(revision), 0) - ? FROM graph_revisions WHERE workflow_id = ?
     )`,
    [workflowId, keep, workflowId],
  ).changes;
}

/** The restore verb needs its own note: "revision 7" alone does not say why somebody went back. */
export function assertRestorable(revision: number | null, note: string): void {
  if (revision === null) throw graphNotFound('revision');
  if (note.length > 200) throw graphValidationError('note', 'note is limited to 200 characters');
}

export { recordEvent };
