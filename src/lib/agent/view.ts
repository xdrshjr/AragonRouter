import { queryAll } from '@/lib/db';
import type {
  AgentRunDto,
  GeneDto,
  GeneListItemDto,
  GeneRevisionDto,
  GeneScopeDto,
  InboxItemDto,
  MemoryDto,
} from '@/lib/agent/dto';
import type { GeneRevision } from '@/lib/agent/gene/revisions';
import { adviceDelivery } from '@/lib/agent/run-feedback';
import type { AgentRun } from '@/lib/agent/runs';
import type { Gene, MemoryNote } from '@/lib/agent/types';

/** `api_keys.id -> name` of one user's keys, for labelling key scopes and activity rows. */
export function keyNamesOf(userId: string): Map<string, string> {
  const rows = queryAll<{ id: string; name: string }>(
    'SELECT id, name FROM api_keys WHERE owner_user_id = ?',
    [userId],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

function scopeOf(
  scope: { scopeKind: 'user' | 'key'; scopeKey: string | null },
  keys: ReadonlyMap<string, string>,
): GeneScopeDto {
  if (scope.scopeKind === 'user') return { kind: 'user', keyId: null, keyName: null };
  return { kind: 'key', keyId: scope.scopeKey, keyName: scope.scopeKey ? (keys.get(scope.scopeKey) ?? null) : null };
}

export function toGeneListItem(gene: Gene, keys: ReadonlyMap<string, string>): GeneListItemDto {
  return {
    id: gene.id,
    name: gene.name,
    purpose: gene.purpose,
    trigger: gene.trigger,
    type: gene.type,
    status: gene.status,
    trust: gene.trust,
    pinned: gene.pinned,
    tags: gene.tags,
    revision: gene.revision,
    stats: { ...gene.stats },
    scope: scopeOf(gene, keys),
    needsReview: gene.needsReview,
    promotedSkillId: gene.promotedSkillId,
    updatedAt: gene.updatedAt,
  };
}

export function toGeneDto(gene: Gene, keys: ReadonlyMap<string, string>): GeneDto {
  return {
    ...toGeneListItem(gene, keys),
    body: gene.body,
    probationUntil: gene.probationUntil,
    why: gene.why,
    signal: gene.signal,
    createdAt: gene.createdAt,
  };
}

export function toRevisionDto(revision: GeneRevision): GeneRevisionDto {
  return {
    revision: revision.revision,
    name: revision.name,
    purpose: revision.purpose,
    trigger: revision.trigger,
    body: revision.body,
    actor: revision.actor,
    createdAt: revision.createdAt,
  };
}

export function toMemoryDto(memory: MemoryNote, keys: ReadonlyMap<string, string>): MemoryDto {
  return {
    id: memory.id,
    title: memory.title,
    summary: memory.summary,
    summaryDerived: memory.summaryDerived,
    body: memory.body,
    tags: memory.tags,
    load: memory.load,
    enabled: memory.enabled,
    status: memory.status,
    source: memory.source,
    scope: scopeOf(memory, keys),
    why: memory.why,
    signal: memory.signal,
    stats: { ...memory.stats },
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
  };
}

const PREVIEW_CHARS = 280;

export function geneToInboxItem(gene: Gene): InboxItemDto {
  return {
    kind: 'gene',
    id: gene.id,
    name: gene.name,
    why: gene.why,
    signal: gene.signal,
    preview: gene.body.slice(0, PREVIEW_CHARS),
    geneType: gene.type,
    createdAt: gene.createdAt,
  };
}

export function memoryToInboxItem(memory: MemoryNote): InboxItemDto {
  return {
    kind: 'memory',
    id: memory.id,
    name: memory.title,
    why: memory.why,
    signal: memory.signal,
    preview: memory.body.slice(0, PREVIEW_CHARS),
    geneType: null,
    createdAt: memory.createdAt,
  };
}

function feedbackOf(run: AgentRun): 'helpful' | 'noise' | null {
  const { feedback } = run.detail;
  return feedback === 'helpful' || feedback === 'noise' ? feedback : null;
}

/** Member view of one activity row (advice text is the user's own data). */
export function toRunDto(run: AgentRun, keys: ReadonlyMap<string, string>): AgentRunDto {
  return {
    id: run.id,
    at: run.createdAt,
    kind: run.kind,
    status: run.status,
    reason: run.reason,
    model: run.modelId,
    keyName: run.apiKeyId ? (keys.get(run.apiKeyId) ?? null) : null,
    fastLabel: run.fastLabel,
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    latencyMs: run.latencyMs,
    turn: run.turn,
    detail: run.detail,
    feedback: feedbackOf(run),
    delivery: run.kind === 'reflection' && run.status === 'advice' ? adviceDelivery(run.detail) : null,
  };
}

/** Administrator view: advice text and entry names are dropped, only counts and codes stay. */
export function toAdminRunDto(run: AgentRun): AgentRunDto {
  const detail: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(run.detail)) {
    if (key === 'advice') continue;
    if (Array.isArray(value)) detail[key] = value.length;
    else if (typeof value === 'number' || typeof value === 'boolean') detail[key] = value;
  }
  return { ...toRunDto(run, new Map()), keyName: null, detail };
}
