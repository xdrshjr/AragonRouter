/**
 * The editable model of one route: form values, validation, payload builders and the
 * pure operations the target-pool editor applies.
 *
 * Kept apart from `route-copy.ts` because it is a different kind of decision: those are
 * the words an operator reads, these are the rules a save must satisfy. Every limit here
 * mirrors `src/lib/model-routes/` (the console may not import it - the two layers are
 * separate work packages), so the client refuses locally what the server would refuse
 * with a 400, and the field the operator is looking at carries the message.
 */

import {
  DEFAULT_ROUTE_MAX_ATTEMPTS,
  DEFAULT_ROUTE_TARGET_WEIGHT,
  DEFAULT_ROUTING_STRATEGY,
  ROUTE_DESCRIPTION_MAX_LENGTH,
  ROUTE_DISPLAY_NAME_MAX_LENGTH,
  ROUTE_MAX_ATTEMPTS_MAX,
  ROUTE_MAX_ATTEMPTS_MIN,
  ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH,
  ROUTE_TARGETS_MAX,
  ROUTE_TARGETS_MIN,
  ROUTE_TARGET_WEIGHT_MAX,
  ROUTE_TARGET_WEIGHT_MIN,
  ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH,
  ROUTING_STRATEGIES,
  type CreateModelRoutePayload,
  type ModelRoutePublic,
  type RouteTargetInput,
  type RoutingStrategy,
  type UpdateModelRoutePayload,
} from '@/components/console/types';
import { promptCounter } from '@/components/console/routes/route-copy';

/* -------------------------------------------------------------------------- */
/* Values                                                                      */
/* -------------------------------------------------------------------------- */

/** One row of the target pool as the editor holds it. */
export interface RouteTargetFormValue {
  /** Stable React key for this row; never sent to the server. */
  key: string;
  providerId: string;
  upstreamModelId: string;
  /** Kept as text because it is an `<input>` value; validated as an integer 1..100. */
  weight: string;
  enabled: boolean;
}

/** One editable route. Numbers stay text: an `<input>` cannot hold `undefined`. */
export interface RouteFormValues {
  publicModelId: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  strategy: RoutingStrategy;
  /** `maxAttempts` as text, validated to 1..5. */
  maxAttempts: string;
  enabled: boolean;
  targets: RouteTargetFormValue[];
}

/** Per-row messages of the pool. `null` means "this field is fine". */
export interface RouteTargetErrors {
  providerId: string | null;
  upstreamModelId: string | null;
  weight: string | null;
}

/** Every message the editor can show. */
export interface RouteFormErrors {
  publicModelId: string | null;
  displayName: string | null;
  description: string | null;
  systemPrompt: string | null;
  maxAttempts: string | null;
  /** Pool-level message: empty pool, too many targets, or a duplicate pair. */
  pool: string | null;
  /** Per-row messages, keyed by {@link RouteTargetFormValue.key}. */
  targets: Record<string, RouteTargetErrors>;
}

/** Which form is being edited; the public model name is only writable when creating. */
export type RouteFormMode = 'create' | 'edit';

/**
 * Monotonic row counter.
 *
 * A row key only has to be unique inside one form instance, and a counter is
 * deterministic - unlike `Math.random()`/`crypto`, which would make a rendered snapshot
 * differ between two runs of the same test.
 */
let targetKeySequence = 0;

/** A fresh, empty row key. */
export function nextTargetKey(): string {
  targetKeySequence += 1;
  return `target-${targetKeySequence}`;
}

/** A blank target row, pointing at `providerId` when the caller knows one. */
export function createEmptyTargetRow(providerId = ''): RouteTargetFormValue {
  return {
    key: nextTargetKey(),
    providerId,
    upstreamModelId: '',
    weight: String(DEFAULT_ROUTE_TARGET_WEIGHT),
    enabled: true,
  };
}

/** The form of a route that does not exist yet: one empty target, defaults everywhere. */
export function createEmptyRouteForm(providerId = ''): RouteFormValues {
  return {
    publicModelId: '',
    displayName: '',
    description: '',
    systemPrompt: '',
    strategy: DEFAULT_ROUTING_STRATEGY,
    maxAttempts: String(DEFAULT_ROUTE_MAX_ATTEMPTS),
    enabled: true,
    targets: [createEmptyTargetRow(providerId)],
  };
}

/** Load a stored route into the editor (the pool keeps its order and weights). */
export function routeToFormValues(route: ModelRoutePublic): RouteFormValues {
  return {
    publicModelId: route.publicModelId,
    displayName: route.displayName,
    description: route.description ?? '',
    systemPrompt: route.systemPrompt ?? '',
    strategy: route.strategy,
    maxAttempts: String(route.maxAttempts),
    enabled: route.enabled,
    targets: route.targets.map((target) => ({
      key: nextTargetKey(),
      providerId: target.providerId,
      upstreamModelId: target.upstreamModelId,
      weight: String(target.weight),
      enabled: target.enabled,
    })),
  };
}

/** No messages: the state a form starts in and returns to after a successful save. */
export function emptyRouteFormErrors(): RouteFormErrors {
  return {
    publicModelId: null,
    displayName: null,
    description: null,
    systemPrompt: null,
    maxAttempts: null,
    pool: null,
    targets: {},
  };
}

/** True when at least one message is set (i.e. the save must be refused locally). */
export function hasRouteFormErrors(errors: RouteFormErrors): boolean {
  const scalar = [
    errors.publicModelId,
    errors.displayName,
    errors.description,
    errors.systemPrompt,
    errors.maxAttempts,
    errors.pool,
  ];
  if (scalar.some((message) => message !== null)) return true;
  return Object.values(errors.targets).some(
    (row) => row.providerId !== null || row.upstreamModelId !== null || row.weight !== null,
  );
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

/** `12` -> `12`, `'x'`/`''`/`1.5` -> `null`, `0`/`101` -> the clamped guard's problem. */
export function parseInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function validateRequiredText(
  value: string,
  label: string,
  maxLength: number,
): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return `${label} is required.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  return null;
}

function validateOptionalText(
  value: string,
  label: string,
  maxLength: number,
): string | null {
  if (value.trim().length > maxLength) {
    return `${label} must be at most ${maxLength} characters.`;
  }
  return null;
}

/** `maxAttempts` must be an integer the kernel accepts (1..5). */
export function validateMaxAttempts(value: string): string | null {
  const parsed = parseInteger(value);
  if (parsed === null || parsed < ROUTE_MAX_ATTEMPTS_MIN || parsed > ROUTE_MAX_ATTEMPTS_MAX) {
    return (
      `Attempts must be a whole number between ${ROUTE_MAX_ATTEMPTS_MIN} ` +
      `and ${ROUTE_MAX_ATTEMPTS_MAX}.`
    );
  }
  return null;
}

/** A weight must be an integer in 1..100 (the kernel's range). */
export function validateWeight(value: string): string | null {
  const parsed = parseInteger(value);
  if (parsed === null || parsed < ROUTE_TARGET_WEIGHT_MIN || parsed > ROUTE_TARGET_WEIGHT_MAX) {
    return (
      `Weight must be a whole number between ${ROUTE_TARGET_WEIGHT_MIN} ` +
      `and ${ROUTE_TARGET_WEIGHT_MAX}.`
    );
  }
  return null;
}

/**
 * The identity of a pool entry, exactly the pair the kernel de-duplicates on.
 *
 * `normalizeTargets` compares `providerId` and `upstreamModelId` after a trim and nothing
 * else, so the comparison here is case-sensitive too: a case-insensitive key would refuse a
 * pair the server accepts (two upstream ids that differ only in case are legal), and the
 * editor must never block a save the kernel would have taken.
 */
function targetIdentity(row: RouteTargetFormValue): string {
  return `${row.providerId.trim()}\u0000${row.upstreamModelId.trim()}`;
}

/**
 * The key of the first row that repeats an earlier `(provider, upstream model)` pair.
 *
 * Two identical rows would silently double that target's share of the traffic, so the
 * kernel refuses them; the editor reports the repeat on the later row, which is the one
 * the operator just added.
 */
export function findDuplicateTargetKey(rows: readonly RouteTargetFormValue[]): string | null {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.providerId.trim().length === 0 || row.upstreamModelId.trim().length === 0) continue;
    const identity = targetIdentity(row);
    if (seen.has(identity)) return row.key;
    seen.add(identity);
  }
  return null;
}

function validateTargetRow(
  row: RouteTargetFormValue,
  duplicateKey: string | null,
): RouteTargetErrors {
  const providerId = row.providerId.trim().length === 0 ? 'Choose a provider.' : null;
  const upstreamModelId = validateRequiredText(
    row.upstreamModelId,
    'Upstream model id',
    ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH,
  );
  const weight = validateWeight(row.weight);
  if (row.key === duplicateKey) {
    return {
      providerId,
      upstreamModelId:
        upstreamModelId ??
        'This provider + model pair is already in the pool; adjust the weight instead.',
      weight,
    };
  }
  return { providerId, upstreamModelId, weight };
}

/** Everything that is wrong with the pool, or a clean set of messages. */
function validatePool(rows: readonly RouteTargetFormValue[]): {
  pool: string | null;
  targets: Record<string, RouteTargetErrors>;
} {
  const duplicateKey = findDuplicateTargetKey(rows);
  const targets: Record<string, RouteTargetErrors> = {};
  for (const row of rows) targets[row.key] = validateTargetRow(row, duplicateKey);
  if (rows.length < ROUTE_TARGETS_MIN) {
    return { pool: 'A route needs at least one target.', targets };
  }
  if (rows.length > ROUTE_TARGETS_MAX) {
    return { pool: `A route accepts at most ${ROUTE_TARGETS_MAX} targets.`, targets };
  }
  return { pool: null, targets };
}

/**
 * Validate the whole form.
 *
 * `mode` matters for exactly one field: `publicModelId` is immutable after creation, so
 * an edit form must not report anything about it even if the (read-only) input holds a
 * stale value.
 */
export function validateRouteForm(values: RouteFormValues, mode: RouteFormMode): RouteFormErrors {
  const pool = validatePool(values.targets);
  return {
    publicModelId:
      mode === 'create'
        ? validateRequiredText(
            values.publicModelId,
            'Public model name',
            ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH,
          )
        : null,
    displayName: validateRequiredText(
      values.displayName,
      'Display name',
      ROUTE_DISPLAY_NAME_MAX_LENGTH,
    ),
    description: validateOptionalText(
      values.description,
      'Description',
      ROUTE_DESCRIPTION_MAX_LENGTH,
    ),
    systemPrompt: promptCounter(values.systemPrompt).overLimit
      ? `The system prompt must be at most ${promptCounter(values.systemPrompt).max} characters.`
      : null,
    maxAttempts: validateMaxAttempts(values.maxAttempts),
    pool: pool.pool,
    targets: pool.targets,
  };
}

/* -------------------------------------------------------------------------- */
/* Payload builders                                                            */
/* -------------------------------------------------------------------------- */

/** Blank text becomes `null`, which is the documented "clear this field" value. */
function toNullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The pool as the wire expects it, in editor order (= `position`). */
export function toRouteTargetInputs(
  rows: readonly RouteTargetFormValue[],
): RouteTargetInput[] {
  return rows.map((row) => {
    const weight = parseInteger(row.weight) ?? DEFAULT_ROUTE_TARGET_WEIGHT;
    return {
      providerId: row.providerId.trim(),
      upstreamModelId: row.upstreamModelId.trim(),
      weight: Math.min(Math.max(weight, ROUTE_TARGET_WEIGHT_MIN), ROUTE_TARGET_WEIGHT_MAX),
      enabled: row.enabled,
    };
  });
}

function numericMaxAttempts(value: string): number {
  return parseInteger(value) ?? DEFAULT_ROUTE_MAX_ATTEMPTS;
}

/**
 * `POST /api/admin/model-routes` body.
 *
 * `displayName` is always sent (the editor requires it), while `description` and
 * `systemPrompt` are sent as `null` when blank - on create that is the same as omitting
 * them, and it keeps one builder for both verbs readable.
 */
export function buildCreateRouteInput(values: RouteFormValues): CreateModelRoutePayload {
  return {
    publicModelId: values.publicModelId.trim(),
    displayName: values.displayName.trim(),
    description: toNullableText(values.description),
    systemPrompt: toNullableText(values.systemPrompt),
    strategy: values.strategy,
    enabled: values.enabled,
    maxAttempts: numericMaxAttempts(values.maxAttempts),
    targets: toRouteTargetInputs(values.targets),
  };
}

/**
 * `PATCH /api/admin/model-routes/[id]` body.
 *
 * `publicModelId` is **never** included: the kernel rejects a change and the type has no
 * field for it, which is how "the name is immutable" is enforced at three layers at once
 * (input, payload, server). `targets` is always sent, so a removal really removes the
 * target instead of leaving it behind.
 */
export function buildUpdateRouteInput(values: RouteFormValues): UpdateModelRoutePayload {
  return {
    displayName: values.displayName.trim(),
    description: toNullableText(values.description),
    systemPrompt: toNullableText(values.systemPrompt),
    strategy: values.strategy,
    enabled: values.enabled,
    maxAttempts: numericMaxAttempts(values.maxAttempts),
    targets: toRouteTargetInputs(values.targets),
  };
}

/* -------------------------------------------------------------------------- */
/* Pool operations (immutable: every function returns new values)              */
/* -------------------------------------------------------------------------- */

/** Append a target row; the caller decides which provider it starts on. */
export function addTargetRow(
  values: RouteFormValues,
  providerId = '',
): RouteFormValues {
  if (values.targets.length >= ROUTE_TARGETS_MAX) return values;
  return { ...values, targets: [...values.targets, createEmptyTargetRow(providerId)] };
}

/** Remove one row by key; the last row is kept so the pool can never become invalid. */
export function removeTargetRow(values: RouteFormValues, key: string): RouteFormValues {
  if (values.targets.length <= ROUTE_TARGETS_MIN) return values;
  return { ...values, targets: values.targets.filter((row) => row.key !== key) };
}

/**
 * Move one row up (`delta` -1) or down (`delta` +1).
 *
 * The new index is clamped rather than wrapped: an operator clicking "up" on the first
 * row means "keep it first", not "move it to the end". `position` follows array order on
 * save, so moving a row is the entire failover-priority edit.
 */
export function moveTargetRow(
  values: RouteFormValues,
  key: string,
  delta: number,
): RouteFormValues {
  const index = values.targets.findIndex((row) => row.key === key);
  if (index < 0) return values;
  const next = index + delta;
  if (next < 0 || next >= values.targets.length) return values;
  const targets = [...values.targets];
  const [row] = targets.splice(index, 1);
  if (!row) return values;
  targets.splice(next, 0, row);
  return { ...values, targets };
}

/** Patch one row (fields the operator changed). */
export function patchTargetRow(
  values: RouteFormValues,
  key: string,
  patch: Partial<Omit<RouteTargetFormValue, 'key'>>,
): RouteFormValues {
  return {
    ...values,
    targets: values.targets.map((row) => (row.key === key ? { ...row, ...patch } : row)),
  };
}

/** Replace the whole value set for one field (a typed `<input>`, a picker, a switch). */
export function patchRouteForm(
  values: RouteFormValues,
  patch: Partial<Omit<RouteFormValues, 'targets'>>,
): RouteFormValues {
  return { ...values, ...patch };
}

/** Where a new pool row should point by default: the first provider of a known protocol. */
export function defaultProviderId(
  providers: readonly { id: string; protocol: string }[],
  protocol: string,
): string {
  const sameProtocol = providers.find((provider) => provider.protocol === protocol);
  return (sameProtocol ?? providers[0])?.id ?? '';
}

/** The strategy a stored value names, or the default when the value is unknown. */
export function toRoutingStrategy(value: string): RoutingStrategy {
  return (ROUTING_STRATEGIES as readonly string[]).includes(value)
    ? (value as RoutingStrategy)
    : DEFAULT_ROUTING_STRATEGY;
}
