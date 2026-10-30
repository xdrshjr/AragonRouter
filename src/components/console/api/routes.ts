import {
  DEFAULT_ROUTE_MAX_ATTEMPTS,
  DEFAULT_ROUTE_TARGET_WEIGHT,
  ROUTE_MAX_ATTEMPTS_MAX,
  ROUTE_MAX_ATTEMPTS_MIN,
  isRoutingStrategy,
  type CreateModelRoutePayload,
  type ModelRoutePublic,
  type Protocol,
  type RouteExclusionReason,
  type RoutePreviewCandidate,
  type RoutePreviewPayload,
  type RoutePreviewSelected,
  type RouteTargetPublic,
  type RoutingStrategy,
  type UpdateModelRoutePayload,
} from '@/components/console/types';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';
import { adminRequest, unwrapData, unwrapList } from './transport';

/**
 * C-ADMIN-ROUTE-API: the model-route ("virtual model") client.
 *
 * A route is one client-visible model name backed by a pool of upstream targets, so every
 * payload below is normalised before the UI renders it: a route without an id or a
 * `publicModelId` cannot be addressed or called, a target without a provider label cannot
 * be explained, and a strategy nobody can render is a protocol fault rather than a blank
 * badge. Other drifted fields fall back (`weight`, `maxAttempts`, counters) so a table row
 * still renders the truth it could be read from.
 */

/** A finite integer in `[min, max]`, else `fallback` - never `NaN` inside a badge. */
function readBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/** A strategy the console can render; anything else is a protocol fault. */
function readRoutingStrategy(value: unknown): RoutingStrategy {
  if (!isRoutingStrategy(value)) throw protocolShapeError('route');
  return value;
}

/** One target of a pool; `id` and the provider label are mandatory for a usable row. */
function normalizeRouteTarget(raw: unknown): RouteTargetPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('route target');
  const record = raw as Record<string, unknown>;
  const protocol = record.protocol;
  if (protocol !== 'anthropic' && protocol !== 'openai') throw protocolShapeError('route target');
  return {
    id: readIdentifier(record.id, 'route target'),
    providerId: readIdentifier(record.providerId, 'route target'),
    providerName: readOptionalText(record.providerName) ?? '',
    protocol,
    upstreamModelId: readIdentifier(record.upstreamModelId, 'route target'),
    weight: readBoundedInteger(record.weight, DEFAULT_ROUTE_TARGET_WEIGHT, 1, 100),
    enabled: record.enabled === true,
    position: readCount(record.position),
  };
}

/**
 * One route. A route without an id or a `publicModelId` cannot be addressed or called,
 * so it is a protocol fault rather than a nameless row in the table.
 */
function normalizeModelRoute(raw: unknown): ModelRoutePublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('route');
  const record = raw as Record<string, unknown>;
  const targets = Array.isArray(record.targets) ? record.targets.map(normalizeRouteTarget) : [];
  return {
    id: readIdentifier(record.id, 'route'),
    publicModelId: readIdentifier(record.publicModelId, 'route'),
    displayName:
      readOptionalText(record.displayName) ?? readIdentifier(record.publicModelId, 'route'),
    description: readOptionalText(record.description),
    systemPrompt: readOptionalText(record.systemPrompt),
    strategy: readRoutingStrategy(record.strategy),
    enabled: record.enabled === true,
    maxAttempts: readBoundedInteger(
      record.maxAttempts,
      DEFAULT_ROUTE_MAX_ATTEMPTS,
      ROUTE_MAX_ATTEMPTS_MIN,
      ROUTE_MAX_ATTEMPTS_MAX,
    ),
    targets,
    createdAt: readCount(record.createdAt),
    updatedAt: readCount(record.updatedAt),
  };
}

/** One exclusion reason the console knows how to label; an unknown code is kept as `null`. */
function readExclusionReason(value: unknown): RouteExclusionReason | null {
  if (
    value === 'target_disabled' ||
    value === 'provider_disabled' ||
    value === 'provider_missing' ||
    value === 'protocol_mismatch' ||
    value === 'no_credential'
  ) {
    return value;
  }
  return null;
}

/** One preview candidate: usable or excluded, always rendered (never dropped). */
function normalizePreviewCandidate(raw: unknown): RoutePreviewCandidate {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('route preview');
  const record = raw as Record<string, unknown>;
  const protocol = record.protocol;
  if (protocol !== 'anthropic' && protocol !== 'openai') throw protocolShapeError('route preview');
  const eligible = record.eligible === true;
  return {
    targetId: readIdentifier(record.targetId, 'route preview'),
    providerId: readOptionalText(record.providerId) ?? '',
    providerName: readOptionalText(record.providerName) ?? '',
    protocol,
    upstreamModelId: readIdentifier(record.upstreamModelId, 'route preview'),
    weight: readBoundedInteger(record.weight, DEFAULT_ROUTE_TARGET_WEIGHT, 1, 100),
    position: readCount(record.position),
    order: readOptionalCount(record.order),
    eligible,
    reason: eligible ? null : readExclusionReason(record.reason),
    message: readOptionalText(record.message),
    coolingDown: record.coolingDown === true,
    consecutiveFailures: readCount(record.consecutiveFailures),
    cooldownUntil: readOptionalCount(record.cooldownUntil),
  };
}

function normalizePreviewSelected(raw: unknown): RoutePreviewSelected {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('route preview');
  const record = raw as Record<string, unknown>;
  const protocol = record.protocol;
  if (protocol !== 'anthropic' && protocol !== 'openai') throw protocolShapeError('route preview');
  return {
    targetId: readIdentifier(record.targetId, 'route preview'),
    providerName: readOptionalText(record.providerName) ?? '',
    protocol,
    upstreamModelId: readIdentifier(record.upstreamModelId, 'route preview'),
    weight: readBoundedInteger(record.weight, DEFAULT_ROUTE_TARGET_WEIGHT, 1, 100),
  };
}

/** The dry-run answer; the protocol the server described is mandatory (the UI tabs on it). */
function normalizeRoutePreview(raw: unknown): RoutePreviewPayload {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('route preview');
  const record = raw as Record<string, unknown>;
  const protocol = record.protocol;
  if (protocol !== 'anthropic' && protocol !== 'openai') throw protocolShapeError('route preview');
  return {
    routeId: readIdentifier(record.routeId, 'route preview'),
    publicModelId: readIdentifier(record.publicModelId, 'route preview'),
    displayName: readOptionalText(record.displayName) ?? '',
    description: readOptionalText(record.description),
    strategy: readRoutingStrategy(record.strategy),
    enabled: record.enabled === true,
    maxAttempts: readBoundedInteger(
      record.maxAttempts,
      DEFAULT_ROUTE_MAX_ATTEMPTS,
      ROUTE_MAX_ATTEMPTS_MIN,
      ROUTE_MAX_ATTEMPTS_MAX,
    ),
    protocol,
    effectiveSystemPrompt: readOptionalText(record.effectiveSystemPrompt),
    selected: Array.isArray(record.selected) ? record.selected.map(normalizePreviewSelected) : [],
    candidates: Array.isArray(record.candidates)
      ? record.candidates.map(normalizePreviewCandidate)
      : [],
  };
}

/** C-ADMIN-ROUTE-API: every route with its pool, `updatedAt` DESC (the server's order). */
export async function listModelRoutes(signal?: AbortSignal): Promise<ModelRoutePublic[]> {
  const payload = await adminRequest('/model-routes', { signal });
  return unwrapList<unknown>(payload).data.map(normalizeModelRoute);
}

/** C-ADMIN-ROUTE-API: one route, addressed by row id or by `publicModelId`. */
export async function getModelRoute(
  id: string,
  signal?: AbortSignal,
): Promise<ModelRoutePublic> {
  const payload = await adminRequest(`/model-routes/${encodeURIComponent(id)}`, { signal });
  return normalizeModelRoute(unwrapData<unknown>(payload));
}

/** C-ADMIN-ROUTE-API: create a route (201) - and with it the client-visible model name. */
export async function createModelRoute(
  input: CreateModelRoutePayload,
  signal?: AbortSignal,
): Promise<ModelRoutePublic> {
  const payload = await adminRequest('/model-routes', { method: 'POST', body: input, signal });
  return normalizeModelRoute(unwrapData<unknown>(payload));
}

/**
 * C-ADMIN-ROUTE-API: partially update a route.
 *
 * The payload type has no `publicModelId`, so the console cannot attempt the one change
 * the kernel rejects; `targets`, when sent, replaces the pool as a whole.
 */
export async function updateModelRoute(
  id: string,
  patch: UpdateModelRoutePayload,
  signal?: AbortSignal,
): Promise<ModelRoutePublic> {
  const payload = await adminRequest(`/model-routes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return normalizeModelRoute(unwrapData<unknown>(payload));
}

/**
 * C-ADMIN-ROUTE-API: delete a route.
 *
 * The endpoint answers 204 for an unknown id too (the operation is idempotent), so this
 * resolves on any success and never invents a "was it there?" answer the server refuses
 * to give.
 */
export async function deleteModelRoute(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/model-routes/${encodeURIComponent(id)}`, { method: 'DELETE', signal });
}

/**
 * C-ADMIN-ROUTE-API: the dry run - which upstreams this route would try, in order.
 *
 * `protocol` travels as a query parameter (`?protocol=anthropic|openai`), not in the body,
 * and a protocol the gateway does not serve is a 400 from the server rather than a
 * default chosen here: showing one pool while the relay used the other would be a lie.
 */
export async function previewModelRoute(
  id: string,
  protocol: Protocol,
  signal?: AbortSignal,
): Promise<RoutePreviewPayload> {
  const query = new URLSearchParams({ protocol });
  const payload = await adminRequest(
    `/model-routes/${encodeURIComponent(id)}/preview?${query.toString()}`,
    { method: 'POST', signal },
  );
  return normalizeRoutePreview(unwrapData<unknown>(payload));
}
