import { queryOne } from '@/lib/db';
import {
  ROUTING_STRATEGIES,
  isProtocol,
  isRoutingStrategy,
  type ModelRouteInput,
  type Protocol,
  type RouteTargetInput,
  type RoutingStrategy,
} from '@/lib/types';

/**
 * C-ROUTE-CORE, validation block: the limits, the domain error and every normalizer.
 *
 * Untrusted input - an HTTP body, a query string, a hand-built test object - is validated
 * once here, at the edge; everything downstream trusts what it receives. A rejected value
 * raises {@link ModelRouteValidationError}, which the route layer maps to HTTP 400.
 *
 * This used to be one 1400-line module (`src/lib/model-routes.ts`). The four blocks -
 * validation, data access, CRUD, health and selection - are now separate files and the
 * barrel (`./index.ts`) is the only entry point, so consumers still import the whole
 * contract from `@/lib/model-routes` and nothing else changed.
 */

/** Bad route input from a caller: mapped to HTTP 400. */
export class ModelRouteValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelRouteValidationError';
  }
}

export const ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH = 200;
export const ROUTE_DISPLAY_NAME_MAX_LENGTH = 120;
export const ROUTE_DESCRIPTION_MAX_LENGTH = 2000;
/** Longest accepted `systemPrompt`, measured after trimming. */
export const ROUTE_SYSTEM_PROMPT_MAX_LENGTH = 8000;
export const ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH = 200;
/** A pool with no target would be a route that can never answer. */
export const ROUTE_TARGETS_MIN = 1;
/** Keeps one request's worst-case fan-out bounded. */
export const ROUTE_TARGETS_MAX = 16;
export const ROUTE_TARGET_WEIGHT_MIN = 1;
export const ROUTE_TARGET_WEIGHT_MAX = 100;
export const DEFAULT_ROUTE_TARGET_WEIGHT = 1;
export const ROUTE_MAX_ATTEMPTS_MIN = 1;
export const ROUTE_MAX_ATTEMPTS_MAX = 5;
export const DEFAULT_ROUTE_MAX_ATTEMPTS = 2;

/** One validated target of a pool, in the shape the write side stores. */
export interface NormalizedRouteTarget {
  providerId: string;
  upstreamModelId: string;
  weight: number;
  enabled: boolean;
}

/** The descriptive half of a route, merged over the stored row by {@link normalizeDraft}. */
export interface RouteDraft {
  displayName: string;
  description: string | null;
  systemPrompt: string | null;
  strategy: RoutingStrategy;
  enabled: boolean;
  maxAttempts: number;
}

export function stripControlCharacters(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, '');
}

function requireString(raw: unknown, field: string): string {
  if (typeof raw !== 'string') throw new ModelRouteValidationError(`${field} must be a string`);
  return raw;
}

function requireInteger(raw: unknown, field: string, min: number, max: number): number {
  const value = typeof raw === 'string' && raw.trim().length > 0 ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ModelRouteValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function integerOrDefault(
  raw: unknown,
  field: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (raw === undefined || raw === null) return fallback;
  return requireInteger(raw, field, min, max);
}

/**
 * Normalize the client-visible model name.
 *
 * @throws ModelRouteValidationError when the value is not a string, has no content once
 *   trimmed/cleaned, or is longer than {@link ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH}.
 */
export function normalizePublicModelId(raw: unknown): string {
  const value = stripControlCharacters(requireString(raw, 'publicModelId')).trim();
  if (value.length === 0) throw new ModelRouteValidationError('publicModelId must not be empty');
  if (value.length > ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH) {
    throw new ModelRouteValidationError(
      `publicModelId must be at most ${ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH} characters`,
    );
  }
  return value;
}

function normalizeDisplayName(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null) return fallback;
  const value = stripControlCharacters(requireString(raw, 'displayName')).trim();
  if (value.length === 0) return fallback;
  if (value.length > ROUTE_DISPLAY_NAME_MAX_LENGTH) {
    throw new ModelRouteValidationError(
      `displayName must be at most ${ROUTE_DISPLAY_NAME_MAX_LENGTH} characters`,
    );
  }
  return value;
}

function normalizeOptionalText(raw: unknown, field: string, maxLength: number): string | null {
  if (raw === undefined || raw === null) return null;
  const value = stripControlCharacters(requireString(raw, field)).trim();
  if (value.length === 0) return null;
  if (value.length > maxLength) {
    throw new ModelRouteValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return value;
}

/**
 * Normalize the prompt injected into every forwarded request.
 *
 * Newlines and tabs are part of a prompt and are kept; only NUL is stripped. A blank
 * value becomes `null`, the documented "do not touch the body" value, so clearing the
 * field in the console really clears it.
 *
 * @throws ModelRouteValidationError for a non-string, or more than
 *   {@link ROUTE_SYSTEM_PROMPT_MAX_LENGTH} characters.
 */
export function normalizeSystemPrompt(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new ModelRouteValidationError('systemPrompt must be a string or null');
  }
  const prompt = raw.replace(/\u0000/g, '').trim();
  if (prompt.length === 0) return null;
  if (prompt.length > ROUTE_SYSTEM_PROMPT_MAX_LENGTH) {
    throw new ModelRouteValidationError(
      `systemPrompt must be at most ${ROUTE_SYSTEM_PROMPT_MAX_LENGTH} characters`,
    );
  }
  return prompt;
}

function normalizeStrategy(raw: unknown, fallback: RoutingStrategy): RoutingStrategy {
  if (raw === undefined || raw === null) return fallback;
  if (!isRoutingStrategy(raw)) {
    throw new ModelRouteValidationError(`strategy must be one of ${ROUTING_STRATEGIES.join(', ')}`);
  }
  return raw;
}

/** Same flag parsing the provider form uses, so every console switch behaves alike. */
function normalizeEnabledFlag(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'boolean') return raw;
  if (raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === 0 || raw === '0' || raw === 'false') return false;
  throw new ModelRouteValidationError('enabled must be a boolean');
}

/**
 * Runtime guard for the inbound protocol (query strings are not typed).
 *
 * @throws ModelRouteValidationError unless the value is a protocol this gateway serves.
 */
export function requireRouteProtocol(raw: unknown): Protocol {
  if (!isProtocol(raw)) {
    throw new ModelRouteValidationError("protocol must be 'anthropic' or 'openai'");
  }
  return raw;
}

/**
 * True when a provider row exists.
 *
 * A plain existence probe, not `getProvider()`: validating a pool must not decrypt an
 * upstream credential just to learn that the id is real.
 */
function providerExists(providerId: string): boolean {
  const row = queryOne<{ id: string }>('SELECT id FROM providers WHERE id = ?', [providerId]);
  return row !== undefined;
}

function normalizeTarget(item: unknown, index: number): NormalizedRouteTarget {
  if (!item || typeof item !== 'object') {
    throw new ModelRouteValidationError(`targets[${index}] must be an object`);
  }
  const candidate = item as RouteTargetInput;
  const providerId = stripControlCharacters(
    requireString(candidate.providerId, `targets[${index}].providerId`),
  ).trim();
  if (providerId.length === 0) {
    throw new ModelRouteValidationError(`targets[${index}].providerId must not be empty`);
  }
  // A target must point at a provider that exists: an unknown id would produce a route
  // that looks configured but can never answer.
  if (!providerExists(providerId)) {
    throw new ModelRouteValidationError(`targets[${index}].providerId is an unknown provider`);
  }
  const upstreamModelId = stripControlCharacters(
    requireString(candidate.upstreamModelId, `targets[${index}].upstreamModelId`),
  ).trim();
  if (upstreamModelId.length === 0) {
    throw new ModelRouteValidationError(`targets[${index}].upstreamModelId must not be empty`);
  }
  if (upstreamModelId.length > ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH) {
    throw new ModelRouteValidationError(
      `targets[${index}].upstreamModelId must be at most ` +
        `${ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH} characters`,
    );
  }
  return {
    providerId,
    upstreamModelId,
    weight: integerOrDefault(
      candidate.weight,
      `targets[${index}].weight`,
      ROUTE_TARGET_WEIGHT_MIN,
      ROUTE_TARGET_WEIGHT_MAX,
      DEFAULT_ROUTE_TARGET_WEIGHT,
    ),
    enabled: normalizeEnabledFlag(candidate.enabled, true),
  };
}

/** Validate and de-duplicate a whole pool; the write side stores the result verbatim. */
export function normalizeTargets(raw: unknown): NormalizedRouteTarget[] {
  if (!Array.isArray(raw)) throw new ModelRouteValidationError('targets must be an array');
  if (raw.length < ROUTE_TARGETS_MIN) {
    throw new ModelRouteValidationError('a route needs at least one target');
  }
  if (raw.length > ROUTE_TARGETS_MAX) {
    throw new ModelRouteValidationError(`a route accepts at most ${ROUTE_TARGETS_MAX} targets`);
  }
  const targets: NormalizedRouteTarget[] = [];
  const seen = new Set<string>();
  raw.forEach((item, index) => {
    const target = normalizeTarget(item, index);
    const key = `${target.providerId}\u0000${target.upstreamModelId}`;
    if (seen.has(key)) {
      // Two identical entries would silently double one target's share of the traffic.
      throw new ModelRouteValidationError(
        `targets[${index}] duplicates ${target.upstreamModelId} on the same provider`,
      );
    }
    seen.add(key);
    targets.push(target);
  });
  return targets;
}

/**
 * Validate the descriptive half of a route, merged over `fallback`.
 *
 * `undefined` keeps the stored value (so one function serves create and partial update),
 * `null`/`''` clears an optional field, and a bad value raises
 * {@link ModelRouteValidationError}.
 */
export function normalizeDraft(input: ModelRouteInput, fallback: RouteDraft): RouteDraft {
  return {
    displayName: normalizeDisplayName(input.displayName, fallback.displayName),
    description:
      input.description === undefined
        ? fallback.description
        : normalizeOptionalText(input.description, 'description', ROUTE_DESCRIPTION_MAX_LENGTH),
    systemPrompt:
      input.systemPrompt === undefined
        ? fallback.systemPrompt
        : normalizeSystemPrompt(input.systemPrompt),
    strategy: normalizeStrategy(input.strategy, fallback.strategy),
    enabled: normalizeEnabledFlag(input.enabled, fallback.enabled),
    maxAttempts: integerOrDefault(
      input.maxAttempts,
      'maxAttempts',
      ROUTE_MAX_ATTEMPTS_MIN,
      ROUTE_MAX_ATTEMPTS_MAX,
      fallback.maxAttempts,
    ),
  };
}
