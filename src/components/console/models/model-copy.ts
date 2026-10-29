/**
 * The DOM-free decisions of the model authorization matrix.
 *
 * Everything that is worth asserting without a browser lives here: the column copy,
 * the cell keys the panel uses to track in-flight switches, the merge of a confirmed
 * server answer over a fetched row, and the operator wording for a refused write. The
 * components next to this file only render what these functions decide.
 */

import {
  ADMIN_REQUIRED_MESSAGE,
  ApiError,
  describeApiFailure,
  isForbidden,
} from '@/components/console/api';
import {
  USER_TIERS,
  type ModelGrants,
  type ModelPublic,
  type ModelSyncResult,
  type UserTier,
} from '@/components/console/types';

/** Copy for a catalog request that never reached the server, or reached it and failed. */
export const MODELS_FAILURE_MESSAGE = 'The model catalog could not be loaded.';

/** Shown under the matrix title; states the semantics the switches implement. */
export const MATRIX_DESCRIPTION =
  'Each row is one model of the catalog, each column one user tier. A switch that is on ' +
  'lets a key of that tier call the model; the relay answers 403 for any other model.';

/** The note that has to accompany the "Add model" dialog (C-CATALOG default open). */
export const NEW_MODEL_NOTE =
  'A new model starts with all three tiers switched on, so nothing is locked out by ' +
  'accident. Close the tiers that should not reach it afterwards.';

/** Header copy per column: the short label plus what the plan means. */
export const TIER_COLUMN_LABELS: Readonly<Record<UserTier, string>> = {
  basic: 'Basic',
  standard: 'Standard',
  premium: 'Premium',
};

export const TIER_COLUMN_HINTS: Readonly<Record<UserTier, string>> = {
  basic: 'Entry plan. New accounts start here.',
  standard: 'Mid plan. Basic models plus the standard grants.',
  premium: 'Top plan. Every model granted to premium.',
};

/** One cell of the matrix, addressed the way the panel tracks it. */
export function grantCellKey(modelRowId: string, tier: UserTier): string {
  return `${modelRowId}:${tier}`;
}

/**
 * Which tiers a model is currently open for.
 *
 * `grants` is complete by contract; reading it through `USER_TIERS` keeps a stray
 * extra key out of the count.
 */
export function allowedTierCount(model: ModelPublic): number {
  return USER_TIERS.reduce((count, tier) => count + (model.grants[tier] ? 1 : 0), 0);
}

/**
 * Merge confirmed writes over a fetched row.
 *
 * A switch that was just accepted must not snap back to the fetched value while the
 * follow-up list request is still in flight, so the panel keeps the confirmed answer
 * per cell and overlays it here. An absent override means "the fetched value is the
 * truth", which is what makes a refresh reconcile instead of shadow.
 */
export function applyEnabledOverride(model: ModelPublic, overrides: EnabledOverrides): ModelPublic {
  const override = overrides[model.id];
  if (override === undefined || override === model.enabled) return model;
  return { ...model, enabled: override };
}

export function applyGrantOverrides(model: ModelPublic, overrides: GrantOverrides): ModelPublic {
  const cells = overrides[model.id];
  if (!cells) return model;
  const grants: Record<UserTier, boolean> = { ...model.grants };
  for (const tier of USER_TIERS) {
    const override = cells[tier];
    if (override !== undefined) grants[tier] = override;
  }
  return { ...model, grants };
}

/** Rows as the table renders them: fetched catalog plus confirmed switch writes. */
export function mergeModelOverrides(
  models: readonly ModelPublic[],
  enabled: EnabledOverrides,
  grants: GrantOverrides,
): ModelPublic[] {
  return models.map((model) => applyGrantOverrides(applyEnabledOverride(model, enabled), grants));
}

/** `{modelId: enabled}` writes the server already confirmed. */
export type EnabledOverrides = Readonly<Record<string, boolean | undefined>>;

/** `{modelId: {tier: allowed}}` writes the server already confirmed. */
export type GrantOverrides = Readonly<
  Record<string, Partial<Record<UserTier, boolean>> | undefined>
>;

/** Put one confirmed cell into an override map without mutating the previous one. */
export function withGrantOverride(
  overrides: GrantOverrides,
  modelRowId: string,
  tier: UserTier,
  allowed: boolean,
): GrantOverrides {
  const current = overrides[modelRowId] ?? {};
  return { ...overrides, [modelRowId]: { ...current, [tier]: allowed } };
}

/** Drop one cell override (the rollback path of a rejected switch). */
export function withoutGrantOverride(
  overrides: GrantOverrides,
  modelRowId: string,
  tier: UserTier,
): GrantOverrides {
  const current = overrides[modelRowId];
  if (!current || current[tier] === undefined) return overrides;
  const next: Partial<Record<UserTier, boolean>> = { ...current };
  delete next[tier];
  if (Object.keys(next).length === 0) {
    const copy = { ...overrides };
    delete copy[modelRowId];
    return copy;
  }
  return { ...overrides, [modelRowId]: next };
}

/**
 * Operator copy for a refused catalog write.
 *
 * A 403 means "your account is not an administrator" and is translated into the shell's
 * own sentence; everything else keeps the server wording, which for this surface is a
 * stable, readable rule (`modelID must be at most 200 characters`).
 */
export function describeModelFailure(error: unknown): string {
  if (isForbidden(error)) return ADMIN_REQUIRED_MESSAGE;
  return describeApiFailure(error);
}

/** Wrap anything the client threw into the `ApiError` shape the panel renders. */
export function toModelError(cause: unknown, fallback = MODELS_FAILURE_MESSAGE): ApiError {
  if (cause instanceof ApiError) return cause;
  return new ApiError(cause instanceof Error ? cause.message : fallback, 0, 'network');
}

/**
 * What to tell the operator after an upstream sync.
 *
 * A sync reports the upstreams it could not read instead of failing as a whole
 * (C-MODELS-WIRE), so the wording distinguishes "nothing was pulled" from "partly
 * pulled", and it never echoes an upstream response body - only provider names.
 */
export function describeSyncResult(result: ModelSyncResult): {
  tone: 'success' | 'warning';
  title: string;
  description: string;
} {
  const failed = result.failedProviders;
  const counts = `${result.added} added, ${result.updated} refreshed`;
  if (failed.length === 0) {
    return { tone: 'success', title: 'Catalog synced', description: `${counts}.` };
  }
  return {
    tone: 'warning',
    title: 'Catalog synced with errors',
    description:
      `${counts}. Could not read ${failed.join(', ')}. ` +
      'Existing grants were left untouched.',
  };
}

/** `3 of 3 tiers` / `2 of 3 tiers` for the summary column. */
export function describeAllowedTiers(model: ModelPublic): string {
  return `${allowedTierCount(model)} of ${USER_TIERS.length} tiers`;
}

/** The grant index of a tier as a sorted, de-duplicated list (C-MODELS-WIRE read view). */
export function sortGrantIndex(index: ModelGrants): ModelGrants {
  const sorted = {} as ModelGrants;
  for (const tier of USER_TIERS) {
    sorted[tier] = [...new Set(index[tier])].sort();
  }
  return sorted;
}
