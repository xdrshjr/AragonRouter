import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { AgentError, conflictError, notFoundError } from '@/lib/agent/errors';
import { embed, encodeVec } from '@/lib/agent/gene/hashvec';
import { newGuidanceId } from '@/lib/agent/ids';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { invalidateGuidanceCache } from '@/lib/agent/guidance/cache';
import { validateGuidanceInput, type CleanGuidance, type GuidanceInput } from '@/lib/agent/guidance/validate';
import { toGuidance, type Guidance, type GuidanceRow } from '@/lib/agent/guidance/rows';

/** The derived embedding is stored on write so a cache rebuild only decodes it (RV3-10). */
function vecOf(clean: Pick<CleanGuidance, 'title' | 'body' | 'tags'>): string {
  return encodeVec(embed(`${clean.title} ${clean.tags.join(' ')} ${clean.body}`));
}

function jsonOrNull(value: readonly string[] | null): string | null {
  return value === null ? null : JSON.stringify(value);
}

export type { Guidance } from '@/lib/agent/guidance/rows';

export function countGuidance(): number {
  const row = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM agent_org_guidance');
  return Number(row?.n ?? 0);
}

export function listGuidance(): Guidance[] {
  return queryAll<GuidanceRow>(
    'SELECT * FROM agent_org_guidance ORDER BY created_at ASC, id ASC',
  ).map(toGuidance);
}

export function getGuidance(id: string): Guidance | null {
  const row = queryOne<GuidanceRow>('SELECT * FROM agent_org_guidance WHERE id = ?', [id]);
  return row ? toGuidance(row) : null;
}

function requireGuidance(id: string): Guidance {
  const found = getGuidance(id);
  if (!found) throw notFoundError('guidance');
  return found;
}

function assertNoClash(fingerprint: string, excludeId?: string): void {
  const row = queryOne<{ id: string }>(
    'SELECT id FROM agent_org_guidance WHERE fingerprint = ? AND id <> ?',
    [fingerprint, excludeId ?? ''],
  );
  if (row) throw conflictError('a guidance entry with the same title and body already exists');
}

function assertCapacity(): void {
  if (countGuidance() >= AGENT_LIMITS.guidanceCap) {
    throw new AgentError('AGENT_LIMIT_REACHED', 'the organization guidance limit is reached', {
      limit: AGENT_LIMITS.guidanceCap,
    });
  }
}

/** Insert already-validated content. The caller owns the transaction when it needs one. */
export function insertCleanGuidance(clean: CleanGuidance, createdBy: string, now: number): Guidance {
  assertNoClash(clean.fingerprint);
  assertCapacity();
  const id = newGuidanceId();
  execute(
    `INSERT INTO agent_org_guidance (id, title, body, tags_json, models_json, tiers_json, always,
       enabled, fingerprint, vec, revision, served_count, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
    [
      id, clean.title, clean.body, JSON.stringify(clean.tags), jsonOrNull(clean.models),
      jsonOrNull(clean.tiers), clean.always ? 1 : 0, clean.enabled ? 1 : 0, clean.fingerprint,
      vecOf(clean), createdBy, now, now,
    ],
  );
  invalidateGuidanceCache();
  return requireGuidance(id);
}

export function createGuidance(
  input: GuidanceInput,
  createdBy: string,
  now: number = Date.now(),
): Guidance {
  return withTransaction(() => insertCleanGuidance(validateGuidanceInput(input), createdBy, now));
}

function mergeInput(current: Guidance, patch: GuidanceInput): GuidanceInput {
  return {
    title: patch.title ?? current.title,
    body: patch.body ?? current.body,
    tags: patch.tags ?? current.tags,
    models: patch.models === undefined ? current.models : patch.models,
    tiers: patch.tiers === undefined ? current.tiers : patch.tiers,
    always: patch.always ?? current.always,
    enabled: patch.enabled ?? current.enabled,
  };
}

/** Partial update; `revision` only moves when the text itself changed. */
export function updateGuidance(id: string, patch: GuidanceInput, now: number = Date.now()): Guidance {
  return withTransaction(() => {
    const current = requireGuidance(id);
    const clean = validateGuidanceInput(mergeInput(current, patch));
    assertNoClash(clean.fingerprint, id);
    const textChanged = current.title !== clean.title || current.body !== clean.body;
    execute(
      `UPDATE agent_org_guidance SET title = ?, body = ?, tags_json = ?, models_json = ?,
         tiers_json = ?, always = ?, enabled = ?, fingerprint = ?, vec = ?, revision = ?,
         updated_at = ? WHERE id = ?`,
      [
        clean.title, clean.body, JSON.stringify(clean.tags), jsonOrNull(clean.models),
        jsonOrNull(clean.tiers), clean.always ? 1 : 0, clean.enabled ? 1 : 0, clean.fingerprint,
        vecOf(clean), textChanged ? current.revision + 1 : current.revision, now, id,
      ],
    );
    invalidateGuidanceCache();
    return requireGuidance(id);
  });
}

export function deleteGuidance(id: string): Guidance {
  const current = requireGuidance(id);
  execute('DELETE FROM agent_org_guidance WHERE id = ?', [id]);
  invalidateGuidanceCache();
  return current;
}
