import { AGENT_LIMITS } from '@/lib/agent/limits';
import { buildDoc, type IndexedDoc } from '@/lib/agent/gene/rank';
import { queryAll } from '@/lib/db';
import { toGuidance, type Guidance, type GuidanceRow } from '@/lib/agent/guidance/rows';

/** One searchable guidance entry: the stored row without its bookkeeping. */
export type GuidanceDoc = IndexedDoc<Guidance>;

function listEnabledRows(): GuidanceRow[] {
  return queryAll<GuidanceRow>(
    'SELECT * FROM agent_org_guidance WHERE enabled = 1 ORDER BY created_at ASC, id ASC LIMIT ?',
    [AGENT_LIMITS.guidanceCap],
  );
}

let cached: { at: number; docs: GuidanceDoc[] } | null = null;

function toDoc(guidance: Guidance, storedVec: string | null): GuidanceDoc {
  const tags = guidance.tags.join(' ');
  return buildDoc(
    guidance,
    [
      { text: guidance.title, weight: 3 },
      { text: tags, weight: 2 },
      { text: guidance.body.slice(0, 400), weight: 1 },
    ],
    `${guidance.title} ${tags} ${guidance.body}`,
    storedVec,
    { prior: 0, pinned: false, scopeKey: null, tags: guidance.tags },
  );
}

/**
 * Enabled entries, indexed. One process-wide copy (the table is at most 100 rows) kept for 60 s
 * and dropped by every administrator write. Never called while `guidance.enabled` is false.
 */
export function loadGuidanceDocs(now: number = Date.now()): GuidanceDoc[] {
  if (cached && now - cached.at < AGENT_LIMITS.indexCacheTtlMs) return cached.docs;
  const docs = listEnabledRows().map((row) => toDoc(toGuidance(row), row.vec));
  cached = { at: now, docs };
  return docs;
}

/** Every entry, disabled ones included and never cached: the administrator dry-run explains them all. */
export function loadAllGuidanceDocs(): GuidanceDoc[] {
  const rows = queryAll<GuidanceRow>(
    'SELECT * FROM agent_org_guidance ORDER BY created_at ASC, id ASC LIMIT ?',
    [AGENT_LIMITS.guidanceCap],
  );
  return rows.map((row) => toDoc(toGuidance(row), row.vec));
}

export function invalidateGuidanceCache(): void {
  cached = null;
}
