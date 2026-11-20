import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { clampFastTarget } from '@/lib/agent/config';
import {
  AGENT_FEATURES,
  type AgentFeature,
  type AgentTier,
  type FastTarget,
  type Placement,
} from '@/lib/agent/types';

const TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'] as const;
const CACHE_MS = 2000;

export interface ModelPolicy {
  modelId: string;
  modelIdLower: string;
  reflection: boolean;
  gene: boolean;
  memory: boolean;
  fastOverride: FastTarget | null;
  reflectionEvery: number | null;
  focus: string | null;
  /** `null` inherits the global `inject.placement`. */
  placement: Placement | null;
  note: string;
  createdAt: number;
  updatedAt: number;
}

interface PolicyRow {
  model_id_lower: string;
  model_id: string;
  reflection: number;
  gene: number;
  memory: number;
  fast_override_json: string | null;
  reflection_every: number | null;
  focus: string | null;
  placement?: string | null;
  note: string;
  created_at: number;
  updated_at: number;
}

function parseTarget(raw: string | null): FastTarget | null {
  if (!raw) return null;
  try {
    return clampFastTarget(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** A damaged stored value reads as "inherit" rather than breaking the plan. */
function parsePlacement(raw: string | null | undefined): Placement | null {
  return raw === 'tail' || raw === 'system' ? raw : null;
}

function toPolicy(row: PolicyRow): ModelPolicy {
  return {
    modelId: row.model_id,
    modelIdLower: row.model_id_lower,
    reflection: Number(row.reflection) === 1,
    gene: Number(row.gene) === 1,
    memory: Number(row.memory) === 1,
    fastOverride: parseTarget(row.fast_override_json),
    reflectionEvery: row.reflection_every === null ? null : Number(row.reflection_every),
    focus: row.focus,
    placement: parsePlacement(row.placement),
    note: row.note,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** Policy keys are the client-facing model name, case-insensitively. */
export function policyKey(modelId: string): string {
  return modelId.trim().toLowerCase();
}

export function getModelPolicy(modelId: string): ModelPolicy | null {
  const row = queryOne<PolicyRow>('SELECT * FROM agent_model_policies WHERE model_id_lower = ?', [
    policyKey(modelId),
  ]);
  return row ? toPolicy(row) : null;
}

export function listModelPolicies(): ModelPolicy[] {
  return queryAll<PolicyRow>('SELECT * FROM agent_model_policies ORDER BY model_id_lower').map(toPolicy);
}

export interface PolicyPatch {
  reflection?: boolean;
  gene?: boolean;
  memory?: boolean;
  /** `null` clears the override (inherit the global target). */
  fastOverride?: FastTarget | null;
  reflectionEvery?: number | null;
  focus?: string | null;
  /** `null` clears the override (inherit the global placement). */
  placement?: Placement | null;
  note?: string;
}

/** Insert or update one policy row; unspecified switches keep their value (default off). */
export function upsertModelPolicy(modelId: string, patch: PolicyPatch, now: number = Date.now()): ModelPolicy {
  const key = policyKey(modelId);
  const current = getModelPolicy(modelId);
  const next = {
    reflection: patch.reflection ?? current?.reflection ?? false,
    gene: patch.gene ?? current?.gene ?? false,
    memory: patch.memory ?? current?.memory ?? false,
    fastOverride: patch.fastOverride === undefined ? (current?.fastOverride ?? null) : patch.fastOverride,
    reflectionEvery:
      patch.reflectionEvery === undefined ? (current?.reflectionEvery ?? null) : patch.reflectionEvery,
    focus: patch.focus === undefined ? (current?.focus ?? null) : patch.focus,
    placement: patch.placement === undefined ? (current?.placement ?? null) : patch.placement,
    note: patch.note ?? current?.note ?? '',
  };
  execute(
    `INSERT INTO agent_model_policies
       (model_id_lower, model_id, reflection, gene, memory, fast_override_json, reflection_every,
        focus, placement, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (model_id_lower) DO UPDATE SET
       reflection = excluded.reflection, gene = excluded.gene, memory = excluded.memory,
       fast_override_json = excluded.fast_override_json, reflection_every = excluded.reflection_every,
       focus = excluded.focus, placement = excluded.placement, note = excluded.note, updated_at = excluded.updated_at`,
    [
      key,
      current?.modelId ?? modelId.trim(),
      next.reflection ? 1 : 0,
      next.gene ? 1 : 0,
      next.memory ? 1 : 0,
      next.fastOverride ? JSON.stringify(next.fastOverride) : null,
      next.reflectionEvery,
      next.focus,
      next.placement,
      next.note,
      current?.createdAt ?? now,
      now,
    ],
  );
  return getModelPolicy(modelId) as ModelPolicy;
}

/** Apply the same switches to many models in one transaction; returns how many were touched. */
export function bulkSetPolicies(
  modelIds: readonly string[],
  patch: Pick<PolicyPatch, 'reflection' | 'gene' | 'memory'>,
  now: number = Date.now(),
): number {
  return withTransaction(() => {
    for (const modelId of modelIds) upsertModelPolicy(modelId, patch, now);
    return modelIds.length;
  });
}

/** Delete a row so the model falls back to the instance defaults. */
export function deleteModelPolicy(modelId: string): boolean {
  return execute('DELETE FROM agent_model_policies WHERE model_id_lower = ?', [policyKey(modelId)]).changes > 0;
}

/* ---- tier matrix ------------------------------------------------------------------ */

export type TierMatrix = Record<AgentFeature, Record<AgentTier, boolean>>;

let matrixCache: { at: number; value: TierMatrix } | null = null;

/** Missing rows read as allowed. */
export function readTierMatrix(now: number = Date.now()): TierMatrix {
  if (matrixCache && now - matrixCache.at < CACHE_MS) return matrixCache.value;
  const matrix = {} as TierMatrix;
  for (const feature of AGENT_FEATURES) {
    matrix[feature] = { basic: true, standard: true, premium: true };
  }
  const rows = queryAll<{ feature: AgentFeature; tier: AgentTier; allowed: number }>(
    'SELECT feature, tier, allowed FROM agent_tier_grants',
  );
  for (const row of rows) {
    if (matrix[row.feature] && TIERS.includes(row.tier)) matrix[row.feature][row.tier] = Number(row.allowed) === 1;
  }
  matrixCache = { at: now, value: matrix };
  return matrix;
}

export function isTierAllowed(feature: AgentFeature, tier: AgentTier): boolean {
  return readTierMatrix()[feature]?.[tier] ?? true;
}

export function setTierGrant(feature: AgentFeature, tier: AgentTier, allowed: boolean, now: number = Date.now()): TierMatrix {
  execute(
    `INSERT INTO agent_tier_grants (feature, tier, allowed, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (feature, tier) DO UPDATE SET allowed = excluded.allowed, updated_at = excluded.updated_at`,
    [feature, tier, allowed ? 1 : 0, now],
  );
  matrixCache = null;
  return readTierMatrix(now);
}

export function resetPolicyCachesForTests(): void {
  matrixCache = null;
}
