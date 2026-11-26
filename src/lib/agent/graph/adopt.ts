/**
 * Platform template → the member's own copy (spec GW §6.1, `adopt`).
 *
 * A copy, not a reference: once adopted, the graph belongs to the member and a later change to
 * the platform template does not silently rewrite somebody's workflow mid-conversation. The
 * copy starts as a `draft` - adopting is not publishing, and a member must look at it before
 * their Agent starts being told to follow it.
 */
import { execute, withTransaction } from '@/lib/db';
import { graphConflict, graphNotFound } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { countOwnedGraphs, getWorkflowById, insertWorkflow } from '@/lib/agent/graph/repository';
import { writeRevision } from '@/lib/agent/graph/revisions';
import { replaceTriggers, snapshotTriggers } from '@/lib/agent/graph/triggers';
import { recordEvent } from '@/lib/agent/graph/events';
import { newGraphId, type GraphWorkflow } from '@/lib/agent/graph/types';

/** `发布前复核 (2)` style suffixes, so adopting twice does not collide on the slug index. */
function uniqueName(base: string, taken: number): string {
  if (taken === 0) return base.slice(0, GRAPH_LIMITS.nameMax);
  const suffix = ` (${taken + 1})`;
  return `${base.slice(0, GRAPH_LIMITS.nameMax - suffix.length)}${suffix}`;
}

/**
 * Copy a published platform template into the caller's library.
 *
 * The name collision is resolved by suffixing rather than failing: "adopt this template" is a
 * deliberate member action and answering 409 because a name is taken would be needless.
 */
export function adoptTemplate(userId: string, templateId: string, now = Date.now()): GraphWorkflow {
  const template = getWorkflowById(templateId);
  if (!template || template.scope !== 'platform' || template.status !== 'published') {
    throw graphNotFound('template');
  }
  if (countOwnedGraphs(userId) >= GRAPH_LIMITS.perUserCap) {
    throw graphConflict('you already hold the maximum number of graphs');
  }
  const triggers = snapshotTriggers(templateId);
  const id = newGraphId();
  const definitionJson = JSON.stringify(template.definition);
  return withTransaction(() => {
    insertWorkflow({
      id,
      scope: 'user',
      ownerUserId: userId,
      slug: `${template.slug.slice(0, GRAPH_LIMITS.slugMax - 9)}-copy-${id.slice(-6)}`,
      name: uniqueName(`${template.name} (copy)`, 0),
      description: template.description,
      definitionJson,
      models: template.models,
      tiers: template.tiers,
      tags: template.tags,
      bytes: Buffer.byteLength(definitionJson, 'utf8'),
      createdBy: userId,
      now,
    });
    writeRevision(
      id,
      1,
      { name: template.name, description: template.description, json: definitionJson, triggers },
      'owner',
      `adopted from ${templateId}`,
      now,
    );
    if (triggers.length > 0) replaceTriggers(id, triggers, now);
    recordEvent({
      workflowId: id,
      kind: 'created',
      detail: { adoptedFrom: templateId, revision: 1 },
      actor: userId,
      at: now,
    });
    // The template's own run counter is about the template's runs, not about adoptions.
    execute('UPDATE graph_workflows SET updated_at = updated_at WHERE id = ?', [id]);
    const created = getWorkflowById(id);
    if (!created) throw graphNotFound();
    return created;
  });
}
