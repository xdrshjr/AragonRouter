/**
 * Create / update / delete and the draft → published → archived state machine (spec GW §6.1).
 *
 * The one rule that makes this module worth having: a write is all-or-nothing. The definition,
 * the trigger set, the version snapshot and the audit event are written inside one transaction,
 * so a graph can never be published at revision N while its snapshot at N says something else.
 */
import { execute, withTransaction } from '@/lib/db';
import { graphConflict, graphNotFound, graphTooLarge, graphValidationError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { bumpRunCounter, countOwnedGraphs, insertWorkflow, updateWorkflow, getMemberWorkflow, getWorkflowById } from '@/lib/agent/graph/repository';
import { writeRevision } from '@/lib/agent/graph/revisions';
import { replaceTriggers, snapshotTriggers } from '@/lib/agent/graph/triggers';
import { recordEvent } from '@/lib/agent/graph/events';
import { validateGraph } from '@/lib/agent/graph/validate';
import { normalizeTags, singleLine } from '@/lib/agent/text';
import {
  newGraphId,
  type GraphActor,
  type GraphDefinition,
  type GraphScope,
  type GraphStatus,
  type GraphWorkflow,
} from '@/lib/agent/graph/types';

export interface GraphWriteInput {
  name: string;
  description?: string;
  definition: GraphDefinition;
  slug?: string;
  models?: string[] | null;
  tiers?: string[] | null;
  tags?: string[];
}

export interface WriteContext {
  userId: string;
  isAdmin: boolean;
  actor: GraphActor;
  /** Set for an administrator writing a platform template. */
  scope?: GraphScope;
  now?: number;
}

function slugify(name: string, fallbackId: string): string {
  const base = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, GRAPH_LIMITS.slugMax);
  if (base.length >= GRAPH_LIMITS.slugMin) return base;
  // A pure-CJK name has no ASCII to slugify: the id is stable and unique, so use it.
  return fallbackId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, GRAPH_LIMITS.slugMax);
}

function definitionJson(definition: GraphDefinition): string {
  return JSON.stringify(definition);
}

/**
 * The definition with every `ui` coordinate removed.
 *
 * `ui` is display-only (spec GW §2.3): dragging a box must not burn one of the twenty kept
 * versions, which is exactly what AC-GW-09 asks for. Comparing the *stripped* forms is what makes
 * "did the text change" answerable, and it is the only place `ui` is treated specially - it is
 * still stored, still returned, just not compared.
 */
function contentJson(definition: GraphDefinition): string {
  return JSON.stringify({
    ...definition,
    nodes: definition.nodes.map((node) => {
      const { ui: _ignored, ...rest } = node;
      return rest;
    }),
  });
}

function assertDefinitionFits(definition: GraphDefinition): string {
  const json = definitionJson(definition);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > GRAPH_LIMITS.definitionBytesMax) {
    throw graphTooLarge(`the definition is limited to ${GRAPH_LIMITS.definitionBytesMax} bytes`);
  }
  return json;
}

function assertValid(definition: GraphDefinition): void {
  const validation = validateGraph(definition);
  if (validation.ok) return;
  const first = validation.issues[0];
  throw graphValidationError(first?.path ?? 'definition', first?.message ?? 'the definition is not valid');
}

function readName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw graphValidationError('name', 'name is required');
  }
  const name = singleLine(value);
  if (name.length > GRAPH_LIMITS.nameMax) {
    throw graphValidationError('name', `name is limited to ${GRAPH_LIMITS.nameMax} characters`);
  }
  return name;
}

function readDescription(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw graphValidationError('description', 'description must be text');
  const description = value.trim();
  if (description.length > GRAPH_LIMITS.descriptionMax) {
    throw graphValidationError('description', `description is limited to ${GRAPH_LIMITS.descriptionMax} characters`);
  }
  return description;
}

function readStringList(value: unknown, field: string, cap: number): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw graphValidationError(field, `${field} must be a list or null`);
  const out = value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
    .slice(0, cap);
  return out.length === 0 ? null : out;
}

/** A create: draft, revision 1, snapshot 1, and the `created` event. */
export function createGraph(ctx: WriteContext, input: GraphWriteInput): GraphWorkflow {
  const now = ctx.now ?? Date.now();
  const scope: GraphScope = ctx.scope ?? 'user';
  const name = readName(input.name);
  const description = readDescription(input.description);
  assertValid(input.definition);
  const json = assertDefinitionFits(input.definition);
  if (scope === 'user' && countOwnedGraphs(ctx.userId) >= GRAPH_LIMITS.perUserCap) {
    throw new Error('GRAPH_LIMIT_REACHED');
  }
  const id = newGraphId();
  const slug = input.slug ? singleLine(input.slug).slice(0, GRAPH_LIMITS.slugMax) : slugify(name, id);
  return withTransaction(() => {
    insertWorkflow({
      id,
      scope,
      ownerUserId: scope === 'platform' ? null : ctx.userId,
      slug,
      name,
      description,
      definitionJson: json,
      models: readStringList(input.models, 'models', GRAPH_LIMITS.modelsMax),
      tiers: readStringList(input.tiers, 'tiers', 3),
      tags: normalizeTags(input.tags ?? [], GRAPH_LIMITS.tagsMax, GRAPH_LIMITS.tagMax),
      bytes: Buffer.byteLength(json, 'utf8'),
      createdBy: ctx.userId,
      now,
    });
    writeRevision(id, 1, { name, description, json, triggers: [] }, ctx.actor, 'created', now);
    recordEvent({ workflowId: id, kind: 'created', detail: { scope, revision: 1 }, actor: ctx.userId, at: now });
    const created = getWorkflowById(id);
    if (!created) throw graphNotFound();
    return created;
  });
}

export interface GraphPatch {
  name?: unknown;
  description?: unknown;
  definition?: unknown;
  slug?: unknown;
  models?: unknown;
  tiers?: unknown;
  tags?: unknown;
  /** Required: the revision the editor last read (spec GW §6.1, AC-GW-08). */
  revision: unknown;
  /** Why this version exists; recorded on the snapshot, never injected. */
  note?: unknown;
}

/** The optional note of a patch: one line, capped, never stored in the definition. */
function readNote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const note = singleLine(value).slice(0, 200);
  return note.length > 0 ? note : null;
}

function readRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw graphValidationError('revision', 'revision is required and must be a positive integer');
  }
  return value;
}

/**
 * A patch. `definition` present means "replace it whole" (a graph is validated as a whole, so
 * a partial node edit is not a thing); `definition` absent means the text and the scopes only.
 *
 * Text that did not change does not bump the revision (AC-GW-09): dragging a node around the
 * canvas stores new `ui` coordinates, and a member who only moved a box should not burn one of
 * the twenty kept versions.
 */
export function patchGraph(
  ctx: WriteContext,
  current: GraphWorkflow,
  patch: GraphPatch,
): { workflow: GraphWorkflow; bumped: boolean } {
  const now = ctx.now ?? Date.now();
  const expectedRevision = readRevision(patch.revision);
  if (expectedRevision !== current.revision) {
    throw graphConflict('this graph was changed elsewhere; reload it before saving', {
      expected: current.revision,
      received: expectedRevision,
    });
  }
  const name = patch.name === undefined ? current.name : readName(patch.name);
  const description = patch.description === undefined ? current.description : readDescription(patch.description);
  const definition = patch.definition === undefined ? current.definition : (patch.definition as GraphDefinition);
  assertValid(definition);
  const json = assertDefinitionFits(definition);
  const models = patch.models === undefined ? current.models : readStringList(patch.models, 'models', GRAPH_LIMITS.modelsMax);
  const tiers = patch.tiers === undefined ? current.tiers : readStringList(patch.tiers, 'tiers', 3);
  const tags = patch.tags === undefined ? current.tags : normalizeTags(patch.tags as string[], GRAPH_LIMITS.tagsMax, GRAPH_LIMITS.tagMax);

  const textChanged =
    contentJson(definition) !== contentJson(current.definition) ||
    name !== current.name ||
    description !== current.description;
  return withTransaction(() => {
    const changes = updateWorkflow(current.id, current.revision, {
      name,
      description,
      definitionJson: json,
      models,
      tiers,
      tags,
      bytes: Buffer.byteLength(json, 'utf8'),
      now,
    });
    if (changes === 0) {
      throw graphConflict('this graph was changed elsewhere; reload it before saving');
    }
    const next = getWorkflowById(current.id);
    if (!next) throw graphNotFound();
    if (textChanged) {
      writeRevision(
        next.id,
        next.revision,
        { name, description, json, triggers: snapshotTriggers(next.id) },
        ctx.actor,
        readNote(patch.note) ?? 'updated',
        now,
      );
    } else {
      // A display-only edit (`ui` coordinates) keeps the snapshot list untouched.
      execute('UPDATE graph_workflows SET revision = ? WHERE id = ?', [current.revision, next.id]);
      const restored = getWorkflowById(next.id);
      if (restored) return { workflow: { ...restored, revision: current.revision }, bumped: false };
    }
    recordEvent({ workflowId: next.id, kind: 'updated', detail: { revision: next.revision }, actor: ctx.userId, at: now });
    return { workflow: next, bumped: textChanged };
  });
}

export type GraphStateAction = 'publish' | 'archive' | 'enable' | 'disable';

/**
 * The state machine. Publishing re-validates: a graph may have been saved as a draft, then
 * had a node deleted by another tab, and "publish" is the last gate before it can inject.
 */
export function setGraphState(
  ctx: WriteContext,
  current: GraphWorkflow,
  action: GraphStateAction,
): GraphWorkflow {
  const now = ctx.now ?? Date.now();
  const status: GraphStatus | null =
    action === 'publish' ? 'published' : action === 'archive' ? 'archived' : null;
  if (status !== null) {
    if (status === 'published') assertValid(current.definition);
    execute(
      `UPDATE graph_workflows
          SET status = ?, updated_at = ?,
              published_by = CASE WHEN ? = 'published' THEN ? ELSE published_by END,
              published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
              archived_at = CASE WHEN ? = 'archived' THEN ? ELSE archived_at END
        WHERE id = ?`,
      [status, now, status, ctx.userId, status, now, status, now, current.id],
    );
    recordEvent({
      workflowId: current.id,
      kind: status === 'published' ? 'published' : 'archived',
      detail: { revision: current.revision },
      actor: ctx.userId,
      at: now,
    });
  } else {
    execute('UPDATE graph_workflows SET enabled = ?, updated_at = ? WHERE id = ?', [
      action === 'enable' ? 1 : 0,
      now,
      current.id,
    ]);
    recordEvent({
      workflowId: current.id,
      kind: 'updated',
      detail: { enabled: action === 'enable' },
      actor: ctx.userId,
      at: now,
    });
  }
  const next = getWorkflowById(current.id);
  if (!next) throw graphNotFound();
  return next;
}

/**
 * A delete. The graph row goes; its revisions cascade; its runs and events stay, because a run
 * that happened is evidence about what the platform did (spec GW §5).
 */
export function deleteGraph(ctx: WriteContext, current: GraphWorkflow): void {
  const now = ctx.now ?? Date.now();
  withTransaction(() => {
    recordEvent({
      workflowId: current.id,
      kind: 'archived',
      detail: { deleted: true, revision: current.revision },
      actor: ctx.userId,
      at: now,
    });
    execute('DELETE FROM graph_workflows WHERE id = ?', [current.id]);
  });
}

/** Load a row the caller may write, or answer "not found" (never "forbidden"). */
export function requireMemberGraph(userId: string, id: string): GraphWorkflow {
  const workflow = getMemberWorkflow(id, userId);
  if (!workflow) throw graphNotFound();
  return workflow;
}

export function requireAnyGraph(id: string): GraphWorkflow {
  const workflow = getWorkflowById(id);
  if (!workflow) throw graphNotFound();
  return workflow;
}

export type { GraphWorkflow };
export { bumpRunCounter, replaceTriggers };
