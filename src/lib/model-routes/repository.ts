import { queryAll, queryOne } from '@/lib/db';
import {
  isRoutingStrategy,
  type ModelRoutePublic,
  type Protocol,
  type RouteTargetPublic,
} from '@/lib/types';
import { stripControlCharacters } from './validation';

/**
 * C-ROUTE-CORE, data-access block: row types, mappers, loaders and the read side.
 *
 * Everything that turns a SQLite row into a public DTO lives here, together with the
 * queries that read `model_routes` and `model_route_targets`. The write side (`./crud`),
 * the health bookkeeping (`./state`) and the routing kernel (`./selection`) all build on
 * these loaders, which is why they are one module instead of being repeated per caller.
 *
 * No function here validates caller input: it is fed by the edge (validation) and by the
 * write side, and SQLite has already typed every column.
 */

/** One `model_routes` row, as DDL declares it. */
export interface RouteRow {
  id: string;
  public_model_id: string;
  public_model_id_lower: string;
  display_name: string;
  description: string | null;
  system_prompt: string | null;
  strategy: string;
  enabled: number;
  max_attempts: number;
  created_at: number;
  updated_at: number;
}

/** One `model_route_targets` row joined with the provider columns the DTO publishes. */
interface TargetRow {
  id: string;
  route_id: string;
  provider_id: string;
  upstream_model_id: string;
  weight: number;
  enabled: number;
  position: number;
  provider_name: string;
  provider_protocol: string;
}

const TARGET_SELECT =
  'SELECT t.id, t.route_id, t.provider_id, t.upstream_model_id, t.weight, t.enabled, ' +
  't.position, p.name AS provider_name, p.protocol AS provider_protocol ' +
  'FROM model_route_targets t JOIN providers p ON p.id = t.provider_id';

/**
 * Normalize a nullable SQLite numeric column to `number | null`.
 *
 * `node:sqlite` may hand an integer back as a `bigint`, so a raw spread of the row would
 * leak a type the DTO does not promise.
 */
export function toOptionalNumber(value: number | bigint | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function toRouteTargetPublic(row: TargetRow): RouteTargetPublic {
  return {
    id: String(row.id),
    providerId: String(row.provider_id),
    providerName: String(row.provider_name),
    // The `providers.protocol` CHECK constraint admits exactly these two values.
    protocol: row.provider_protocol as Protocol,
    upstreamModelId: String(row.upstream_model_id),
    weight: Number(row.weight),
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
  };
}

function toModelRoutePublic(row: RouteRow, targets: RouteTargetPublic[]): ModelRoutePublic {
  return {
    id: String(row.id),
    publicModelId: String(row.public_model_id),
    displayName: String(row.display_name),
    description: row.description === null ? null : String(row.description),
    systemPrompt: row.system_prompt === null ? null : String(row.system_prompt),
    // The DDL CHECK constraint admits exactly the three strategies; the guard only
    // covers a hand-edited database, where priority order is the predictable reading.
    strategy: isRoutingStrategy(row.strategy) ? row.strategy : 'failover',
    enabled: Number(row.enabled) === 1,
    maxAttempts: Number(row.max_attempts),
    targets,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function loadTargetsForRoutes(routeIds: string[]): Map<string, RouteTargetPublic[]> {
  const grouped = new Map<string, RouteTargetPublic[]>();
  if (routeIds.length === 0) return grouped;
  const placeholders = routeIds.map(() => '?').join(', ');
  const rows = queryAll<TargetRow>(
    `${TARGET_SELECT} WHERE t.route_id IN (${placeholders}) ` +
      'ORDER BY t.route_id ASC, t.position ASC, t.id ASC',
    routeIds,
  );
  for (const row of rows) {
    const routeId = String(row.route_id);
    const list = grouped.get(routeId) ?? [];
    list.push(toRouteTargetPublic(row));
    grouped.set(routeId, list);
  }
  return grouped;
}

function loadRoute(row: RouteRow | null): ModelRoutePublic | null {
  if (!row) return null;
  const id = String(row.id);
  return toModelRoutePublic(row, loadTargetsForRoutes([id]).get(id) ?? []);
}

function findRouteRowById(id: string): RouteRow | null {
  return queryOne<RouteRow>('SELECT * FROM model_routes WHERE id = ?', [id]) ?? null;
}

function findRouteRowByPublicModelId(publicModelId: string): RouteRow | null {
  const row = queryOne<RouteRow>('SELECT * FROM model_routes WHERE public_model_id = ?', [
    publicModelId,
  ]);
  return row ?? null;
}

/**
 * Resolve a route row from either its row id or its `publicModelId`.
 *
 * The row id wins, so the two never fight over the same string: console links use the
 * id, and the admin endpoints keep accepting "id or model id" like the rest of this
 * codebase does.
 */
export function findRouteRow(identifier: unknown): RouteRow | null {
  if (typeof identifier !== 'string') return null;
  const value = identifier.trim();
  if (value.length === 0) return null;
  return findRouteRowById(value) ?? findRouteRowByPublicModelId(value);
}

export interface ListRoutesOptions {
  /** Relay-side listing: only routes an inbound request may actually hit. */
  enabledOnly?: boolean;
}

/** C-ROUTE-CORE: every route, newest first, each with its pool in `position` order. */
export function listRoutes(options: ListRoutesOptions = {}): ModelRoutePublic[] {
  const where = options.enabledOnly ? 'WHERE enabled = 1 ' : '';
  const rows = queryAll<RouteRow>(
    `SELECT * FROM model_routes ${where}ORDER BY created_at DESC, id DESC`,
  );
  const grouped = loadTargetsForRoutes(rows.map((row) => String(row.id)));
  return rows.map((row) => {
    const id = String(row.id);
    return toModelRoutePublic(row, grouped.get(id) ?? []);
  });
}

/** C-ROUTE-CORE: enabled routes only - the relay's view of the world. */
export function listEnabledRoutes(): ModelRoutePublic[] {
  return listRoutes({ enabledOnly: true });
}

/**
 * C-ROUTE-CORE: one route by row id **or** `publicModelId`, or `null`.
 *
 * Disabled routes are returned: this is the admin read path. The gateway path is
 * {@link findRouteByPublicModelId}, which hides them on purpose.
 */
export function getRoute(identifier: unknown): ModelRoutePublic | null {
  return loadRoute(findRouteRow(identifier));
}

/**
 * C-ROUTE-CORE: the route an inbound request resolves to, or `null`.
 *
 * Matching is exact (the client sends the name verbatim). A **disabled** route is
 * deliberately invisible here, which is what makes "switch the route off" behave exactly
 * like "the route never existed": the request falls back to the plain provider path.
 * Pass `{ includeDisabled: true }` for admin lookups.
 */
export function findRouteByPublicModelId(
  publicModelId: unknown,
  options: { includeDisabled?: boolean } = {},
): ModelRoutePublic | null {
  if (typeof publicModelId !== 'string') return null;
  const value = stripControlCharacters(publicModelId).trim();
  if (value.length === 0) return null;
  const row = findRouteRowByPublicModelId(value);
  if (!row) return null;
  if (!options.includeDisabled && Number(row.enabled) !== 1) return null;
  return loadRoute(row);
}
