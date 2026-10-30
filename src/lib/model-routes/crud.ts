import { newId } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { findModelByModelId, setModelEnabled, upsertModel } from '@/lib/model-catalog';
import { isRoutingStrategy, type ModelRouteInput, type ModelRoutePublic } from '@/lib/types';
import { findRouteRow, getRoute, type RouteRow } from './repository';
import {
  DEFAULT_ROUTE_MAX_ATTEMPTS,
  ModelRouteValidationError,
  normalizeDraft,
  normalizePublicModelId,
  normalizeTargets,
  type NormalizedRouteTarget,
  type RouteDraft,
} from './validation';

/**
 * C-ROUTE-CORE, write side: create, update and delete, plus the `models` catalog hand-off.
 *
 * A route is the one model name a client sees; behind it sits a pool of upstream targets.
 * Two rules shape the writes:
 *
 *  1. **A save replaces the pool, not its history.** Targets are matched on
 *     `(providerId, upstreamModelId)`, so a target that survives an edit keeps its row id -
 *     and with it its failure count, cooldown and rotation weight.
 *  2. **Deleting a route disables, never deletes, its catalog row**, so the tier grants
 *     configured for that public model survive in case the route comes back.
 *
 * Untrusted input was already validated by `./validation` (`normalizeDraft` /
 * `normalizeTargets`); what remains here is persistence and constraint translation.
 */

/** The `models.provider` marker of a catalog row that belongs to a route. */
export const ROUTE_CATALOG_PROVIDER = 'route';

/**
 * Upsert the `models` catalog row that mirrors a route.
 *
 * `provider='route'` marks the row as owned by this module and `note` carries the
 * display name, so the tier matrix and the client model list show the same label.
 * `upsertModel` seeds the three tiers as allowed for a new row and never resets an
 * existing grant, which is precisely what the matrix needs.
 */
function syncCatalogEntry(publicModelId: string, displayName: string, reenable: boolean): void {
  const entry = upsertModel({
    modelId: publicModelId,
    provider: ROUTE_CATALOG_PROVIDER,
    note: displayName,
  });
  // A route created again after being deleted must reappear in the client model list,
  // otherwise the gateway would serve a model the console claims is gone. Creation only:
  // an admin who closed a tier keeps that decision.
  if (reenable && !entry.enabled) setModelEnabled(entry.id, true);
}

/** Disable (never delete) the catalog row of a deleted route; grants stay untouched. */
function disableCatalogEntry(publicModelId: string): void {
  const entry = findModelByModelId(publicModelId);
  if (entry && entry.enabled) setModelEnabled(entry.id, false);
}

/** Map a SQLite constraint violation onto the domain error the API layer understands. */
function translateConstraintError(error: unknown, publicModelId: string): unknown {
  const message = error instanceof Error ? error.message : '';
  if (/UNIQUE constraint failed: model_routes\.public_model_id_lower/.test(message)) {
    return new ModelRouteValidationError(`publicModelId "${publicModelId}" is already in use`);
  }
  if (/FOREIGN KEY constraint failed/.test(message)) {
    return new ModelRouteValidationError('a target refers to a provider that no longer exists');
  }
  return error;
}

/**
 * Replace the whole pool of a route.
 *
 * Targets are matched on `(providerId, upstreamModelId)`: one that survives a save keeps
 * its row id, so its failure count, cooldown and rotation weight are not reset by an
 * unrelated edit. Everything else is deleted, which is what makes a full replacement
 * leave no orphan rows behind (their `model_route_state` rows cascade away with them).
 *
 * `targets` is never empty: {@link normalizeTargets} rejects an empty pool.
 */
function replaceRouteTargets(routeId: string, targets: NormalizedRouteTarget[]): void {
  const existing = queryAll<{ id: string; provider_id: string; upstream_model_id: string }>(
    'SELECT id, provider_id, upstream_model_id FROM model_route_targets WHERE route_id = ?',
    [routeId],
  );
  const reusable = new Map<string, string>();
  for (const row of existing) {
    reusable.set(
      `${String(row.provider_id)}\u0000${String(row.upstream_model_id)}`,
      String(row.id),
    );
  }
  const kept: string[] = [];
  targets.forEach((target, index) => {
    const id = reusable.get(`${target.providerId}\u0000${target.upstreamModelId}`) ?? newId();
    kept.push(id);
    execute(
      'INSERT INTO model_route_targets ' +
        '(id, route_id, provider_id, upstream_model_id, weight, enabled, position) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET ' +
        'provider_id = excluded.provider_id, upstream_model_id = excluded.upstream_model_id, ' +
        'weight = excluded.weight, enabled = excluded.enabled, position = excluded.position',
      [
        id,
        routeId,
        target.providerId,
        target.upstreamModelId,
        target.weight,
        target.enabled ? 1 : 0,
        index,
      ],
    );
  });
  const placeholders = kept.map(() => '?').join(', ');
  execute(`DELETE FROM model_route_targets WHERE route_id = ? AND id NOT IN (${placeholders})`, [
    routeId,
    ...kept,
  ]);
}

function draftFromRow(row: RouteRow): RouteDraft {
  return {
    displayName: String(row.display_name),
    description: row.description === null ? null : String(row.description),
    systemPrompt: row.system_prompt === null ? null : String(row.system_prompt),
    strategy: isRoutingStrategy(row.strategy) ? row.strategy : 'failover',
    enabled: Number(row.enabled) === 1,
    maxAttempts: Number(row.max_attempts),
  };
}

function defaultDraft(publicModelId: string): RouteDraft {
  return {
    displayName: publicModelId,
    description: null,
    systemPrompt: null,
    strategy: 'failover',
    enabled: true,
    maxAttempts: DEFAULT_ROUTE_MAX_ATTEMPTS,
  };
}

function assertPublicModelIdAvailable(publicModelId: string): void {
  const row = queryOne<{ id: string }>(
    'SELECT id FROM model_routes WHERE public_model_id_lower = ?',
    [publicModelId.toLowerCase()],
  );
  if (!row) return;
  throw new ModelRouteValidationError(`publicModelId "${publicModelId}" is already in use`);
}

/**
 * C-ROUTE-CORE: create a route.
 *
 * @param input `publicModelId` and `targets` are required; everything else defaults to
 *   `displayName = publicModelId`, strategy `failover`, enabled, 2 attempts.
 * @param now clock override (epoch ms) so tests can pin `createdAt`/`updatedAt`.
 * @throws ModelRouteValidationError on any invalid field, an empty/oversized pool, an
 *   unknown provider, a duplicate target, or a `publicModelId` that already exists
 *   (compared case-insensitively).
 */
export function createRoute(input: ModelRouteInput, now: number = Date.now()): ModelRoutePublic {
  if (!input || typeof input !== 'object') {
    throw new ModelRouteValidationError('route body must be an object');
  }
  const publicModelId = normalizePublicModelId(input.publicModelId);
  const draft = normalizeDraft(input, defaultDraft(publicModelId));
  const targets = normalizeTargets(input.targets);
  assertPublicModelIdAvailable(publicModelId);

  const id = newId();
  const timestamp = Math.trunc(now);
  try {
    withTransaction(() => {
      execute(
        'INSERT INTO model_routes (id, public_model_id, public_model_id_lower, display_name, ' +
          'description, system_prompt, strategy, enabled, max_attempts, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          publicModelId,
          publicModelId.toLowerCase(),
          draft.displayName,
          draft.description,
          draft.systemPrompt,
          draft.strategy,
          draft.enabled ? 1 : 0,
          draft.maxAttempts,
          timestamp,
          timestamp,
        ],
      );
      replaceRouteTargets(id, targets);
      syncCatalogEntry(publicModelId, draft.displayName, true);
    });
  } catch (error) {
    throw translateConstraintError(error, publicModelId);
  }

  const created = getRoute(id);
  if (!created) throw new Error('failed to persist the route');
  return created;
}

/**
 * C-ROUTE-CORE: partially update a route.
 *
 * Omitted fields keep their stored value; `description`/`systemPrompt` accept `null` (or
 * `''`) to be cleared; `targets`, when present, replaces the pool as a whole.
 * `publicModelId` is immutable: repeating the stored value is allowed (the console sends
 * back the object it loaded), changing it raises {@link ModelRouteValidationError}.
 *
 * @returns the updated route, or `null` when no route matches `identifier`.
 * @throws ModelRouteValidationError on any invalid field or an empty/oversized pool.
 */
export function updateRoute(
  identifier: unknown,
  input: ModelRouteInput,
  now: number = Date.now(),
): ModelRoutePublic | null {
  const row = findRouteRow(identifier);
  if (!row) return null;
  if (!input || typeof input !== 'object') {
    throw new ModelRouteValidationError('route body must be an object');
  }
  const storedPublicModelId = String(row.public_model_id);
  if (input.publicModelId !== undefined) {
    const requested = normalizePublicModelId(input.publicModelId);
    if (requested !== storedPublicModelId) {
      throw new ModelRouteValidationError(
        'publicModelId cannot be changed after a route is created',
      );
    }
  }
  const draft = normalizeDraft(input, draftFromRow(row));
  const targets = input.targets === undefined ? null : normalizeTargets(input.targets);
  const routeId = String(row.id);

  try {
    withTransaction(() => {
      execute(
        'UPDATE model_routes SET display_name = ?, description = ?, system_prompt = ?, ' +
          'strategy = ?, enabled = ?, max_attempts = ?, updated_at = ? WHERE id = ?',
        [
          draft.displayName,
          draft.description,
          draft.systemPrompt,
          draft.strategy,
          draft.enabled ? 1 : 0,
          draft.maxAttempts,
          Math.trunc(now),
          routeId,
        ],
      );
      if (targets) replaceRouteTargets(routeId, targets);
      // Keeps `models.note` equal to the display name and re-marks the row as a route.
      syncCatalogEntry(storedPublicModelId, draft.displayName, false);
    });
  } catch (error) {
    throw translateConstraintError(error, storedPublicModelId);
  }
  return getRoute(routeId);
}

/**
 * C-ROUTE-CORE: delete a route, its pool, its health rows and its rotation cursor.
 *
 * The `models` catalog row is **disabled, not deleted**, so the tier grants configured
 * for that public model survive in case the route comes back.
 *
 * @returns `true` when a route was removed, `false` when nothing matched.
 */
export function deleteRoute(identifier: unknown): boolean {
  const row = findRouteRow(identifier);
  if (!row) return false;
  const routeId = String(row.id);
  const publicModelId = String(row.public_model_id);
  withTransaction(() => {
    // Explicit deletes instead of relying on ON DELETE CASCADE: the pragma that enables
    // foreign keys is best-effort (it is skipped on some filesystems), and a route must
    // never leave live targets behind.
    execute('DELETE FROM model_route_cursor WHERE route_id = ?', [routeId]);
    execute('DELETE FROM model_route_state WHERE route_id = ?', [routeId]);
    execute('DELETE FROM model_route_targets WHERE route_id = ?', [routeId]);
    execute('DELETE FROM model_routes WHERE id = ?', [routeId]);
    disableCatalogEntry(publicModelId);
  });
  return true;
}
