/**
 * The DOM-free decisions of the model-route console.
 *
 * Everything worth asserting without a browser lives here: the operator copy, the
 * strategy labels, the "how many targets / how many unavailable" summary, the preview
 * wording, and the failure translation. The components next to this file only render
 * what these functions decide, which is what keeps a preview sentence and a table column
 * from drifting apart.
 *
 * Two rules drive the module:
 *
 *  1. **The server owns the decision.** A preview arrives with `selected` and
 *     `candidates` already computed by the routing kernel; nothing here re-runs a
 *     selection, so what an administrator reads cannot disagree with what the relay does.
 *  2. **Never echo a response body.** Every failure is reported through the typed
 *     `ApiError` the client layer produced (the `{error:{message}}` envelope), never by
 *     printing whatever the server happened to return.
 */

import {
  ADMIN_REQUIRED_MESSAGE,
  ApiError,
  describeApiFailure,
  isForbidden,
} from '@/components/console/api';
import { formatDateTime, formatRelativeTime } from '@/components/console/format';
import {
  ROUTING_STRATEGIES,
  ROUTE_MAX_ATTEMPTS_MAX,
  ROUTE_MAX_ATTEMPTS_MIN,
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  type ModelRoutePublic,
  type RouteExclusionReason,
  type RoutePreviewCandidate,
  type RoutePreviewPayload,
  type RoutingStrategy,
} from '@/components/console/types';

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

/** Shown under the list title: what a route *is*, in one sentence. */
export const ROUTES_INTRO =
  'A route is one client-visible model name served by a pool of upstream targets. ' +
  'Clients only ever send the public model name; the gateway picks a target for them.';

/** The dry-run explanation, shown in the preview dialog. */
export const PREVIEW_INTRO =
  'A dry run: the rotation cursor is not advanced, no failure counter is touched and no ' +
  'upstream is contacted. The order below is exactly what the relay would try right now.';

/** Why `publicModelId` is locked once the route exists. */
export const PUBLIC_MODEL_ID_LOCKED_NOTE =
  'The public model name is the id every client sends, so it cannot be changed after the ' +
  'route exists - doing so would silently break every integration already pointing at it.';

/** What an empty system prompt means. */
export const SYSTEM_PROMPT_CLEAR_NOTE =
  'Leave this empty to forward the request body untouched. A non-empty prompt is injected ' +
  'into every request this route serves.';

/**
 * How the prompt is injected, per protocol.
 *
 * Stated in the editor because the two protocol families differ and an operator writing an
 * Anthropic-style prompt should know it is prepended rather than replacing anything.
 */
export const SYSTEM_PROMPT_INJECTION_NOTE =
  'Anthropic: a string `system` is kept and the prompt is put in front of it, an array gets a ' +
  'text block prepended. OpenAI: a leading {role:"system"} message is added. Nothing is ever ' +
  'replaced or reordered.';

/** The pool editor note: order and weight semantics. */
export const TARGET_POOL_NOTE =
  'Order matters for failover: the first usable target is tried first. The weight is only ' +
  'used by the weighted strategy (1 = lightest share, 100 = heaviest).';

/** One sentence per strategy, matching C-ROUTE-CORE. */
export const STRATEGY_HINTS: Readonly<Record<RoutingStrategy, string>> = {
  failover: 'Primary/standby: the first usable target in pool order, the next one on failure.',
  'round-robin': 'Rotates the cursor so every healthy target takes its turn.',
  weighted: 'Smooth weighted rotation: a target with a bigger weight gets proportionally more.',
};

/** Short column label per strategy. */
export const STRATEGY_LABELS: Readonly<Record<RoutingStrategy, string>> = {
  failover: 'Failover',
  'round-robin': 'Round robin',
  weighted: 'Weighted',
};

/** Picker options, in the kernel's own order. */
export const STRATEGY_OPTIONS: readonly { value: RoutingStrategy; label: string }[] =
  ROUTING_STRATEGIES.map((strategy) => ({ value: strategy, label: STRATEGY_LABELS[strategy] }));

/** The failure budget picker (`maxAttempts`, 1..5). */
export const MAX_ATTEMPTS_OPTIONS: readonly number[] = Array.from(
  { length: ROUTE_MAX_ATTEMPTS_MAX - ROUTE_MAX_ATTEMPTS_MIN + 1 },
  (_unused, index) => ROUTE_MAX_ATTEMPTS_MIN + index,
);

/** Operator wording per exclusion reason (the server also sends a full sentence). */
export const EXCLUSION_LABELS: Readonly<Record<RouteExclusionReason, string>> = {
  target_disabled: 'Target switched off',
  provider_disabled: 'Provider switched off',
  provider_missing: 'Provider deleted',
  protocol_mismatch: 'Other protocol',
  no_credential: 'No usable key',
};

/** Fallback sentence for a provider whose key pool has nothing the relay can use. */
export const NO_CREDENTIAL_DETAIL =
  'The provider has no enabled key. Add one on its Keys page before this target can serve.';

/** Title of the list failure card. */
export const ROUTES_FAILURE_TITLE = 'The route list is unavailable';

/** Fallback message when the client threw something that is not an `ApiError`. */
export const ROUTES_FAILURE_MESSAGE = 'The model routes could not be loaded.';

/** Title of the preview failure card. */
export const PREVIEW_FAILURE_TITLE = 'The preview could not be computed';

/** Fallback message of a failed preview. */
export const PREVIEW_FAILURE_MESSAGE = 'The dry run did not complete.';

/** Title of the empty state (no route exists yet). */
export const ROUTES_EMPTY_TITLE = 'No model routes yet';

/** Body of the empty state. */
export const ROUTES_EMPTY_DESCRIPTION =
  'Create a route to expose one model name backed by several upstream targets. Until then ' +
  'requests are forwarded exactly as before.';

/** What the pool editor says when the provider list is empty. */
export const NO_PROVIDERS_NOTE =
  'Add an upstream provider first: a target is a provider plus the real model id it serves.';

/** Label of the "no prompt" row of the preview. */
export const NO_SYSTEM_PROMPT_LABEL = 'None: the forwarded body is left untouched.';

/** Tooltip-free explanation of the target count column. */
export const TARGET_SUMMARY_HINT =
  'Unavailable means the target is switched off in the pool; a target whose provider speaks ' +
  'the other protocol is reported by the preview, not by the list.';

/* -------------------------------------------------------------------------- */
/* List decisions                                                              */
/* -------------------------------------------------------------------------- */

/** The label of one strategy. */
export function strategyLabel(strategy: RoutingStrategy): string {
  return STRATEGY_LABELS[strategy];
}

/** The sentence under the strategy picker. */
export function strategyHint(strategy: RoutingStrategy): string {
  return STRATEGY_HINTS[strategy];
}

/** How many targets the pool holds. */
export function countTargets(route: ModelRoutePublic): number {
  return route.targets.length;
}

/**
 * How many targets cannot receive traffic as configured.
 *
 * Only the *stored* switch is counted here: protocol eligibility depends on the inbound
 * endpoint, which is the preview's job (a route can legitimately mix protocols for its
 * two endpoints). Counting it here would show a permanent "unavailable" for a target that
 * is perfectly healthy on the other endpoint.
 */
export function countUnavailableTargets(route: ModelRoutePublic): number {
  let unavailable = 0;
  for (const target of route.targets) {
    if (!target.enabled) unavailable += 1;
  }
  return unavailable;
}

/** `3 targets · 1 unavailable` - the pool summary of the list and the editor header. */
export function describeTargetSummary(route: ModelRoutePublic): string {
  const total = countTargets(route);
  const unavailable = countUnavailableTargets(route);
  const targets = `${total} target${total === 1 ? '' : 's'}`;
  if (unavailable === 0) return targets;
  return `${targets} · ${unavailable} unavailable`;
}

/** The switch column's badge: a route is either served or not. */
export function describeRouteStatus(route: ModelRoutePublic): {
  tone: 'success' | 'neutral';
  label: string;
} {
  return route.enabled ? { tone: 'success', label: 'Live' } : { tone: 'neutral', label: 'Off' };
}

/** The protocols represented in a pool, for the list's protocol column. */
export function describePoolProtocols(route: ModelRoutePublic): string {
  const protocols = new Set(route.targets.map((target) => target.protocol));
  if (protocols.size === 0) return '—';
  return [...protocols].sort().join(' + ');
}

/**
 * A route timestamp (epoch ms) as an ISO string, or `null` when the value is unusable.
 *
 * The route tables store integers while every formatter in `format.ts` speaks ISO, so the
 * conversion happens once, here, instead of in each component.
 */
export function routeTimestampIso(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** Absolute `updatedAt` for the table column. */
export function describeRouteUpdatedAt(route: ModelRoutePublic): string {
  return formatDateTime(routeTimestampIso(route.updatedAt));
}

/** Relative `updatedAt`, for the editor header. */
export function describeRouteUpdatedAgo(route: ModelRoutePublic, now: number = Date.now()): string {
  return formatRelativeTime(routeTimestampIso(route.updatedAt), now);
}

/** `Failover · 2 attempts` - the subtitle of the strategy column. */
export function describeRoutingSummary(route: ModelRoutePublic): string {
  const attempts = `${route.maxAttempts} attempt${route.maxAttempts === 1 ? '' : 's'}`;
  return `${strategyLabel(route.strategy)} · ${attempts}`;
}

/** True when the route injects a prompt (used for the list's prompt badge). */
export function hasSystemPrompt(route: ModelRoutePublic): boolean {
  return route.systemPrompt !== null && route.systemPrompt.trim().length > 0;
}

/* -------------------------------------------------------------------------- */
/* System prompt counter                                                       */
/* -------------------------------------------------------------------------- */

export interface PromptCounter {
  /** Characters the server would store (trimmed length), clamped at zero. */
  used: number;
  max: number;
  remaining: number;
  /** True when the value exceeds the server's ceiling (the save must be refused). */
  overLimit: boolean;
}

/**
 * The character counter under the prompt field.
 *
 * Measured exactly the way the kernel measures it - after `trim()`, with `\u0000`
 * removed - so the number the operator watches is the number the server enforces. A
 * counter that counted raw keystrokes would let a trailing newline block a save the
 * server would have accepted.
 */
export function promptCounter(value: string): PromptCounter {
  const normalized = value.replace(/\u0000/g, '').trim();
  const used = normalized.length;
  return {
    used,
    max: ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
    remaining: Math.max(0, ROUTE_SYSTEM_PROMPT_MAX_LENGTH - used),
    overLimit: used > ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  };
}

/* -------------------------------------------------------------------------- */
/* Preview decisions                                                           */
/* -------------------------------------------------------------------------- */

/** How many candidates the relay could actually try. */
export function countUsableCandidates(preview: RoutePreviewPayload): number {
  return preview.selected.length;
}

/** How many candidates are excluded, with a reason. */
export function countExcludedCandidates(preview: RoutePreviewPayload): number {
  let excluded = 0;
  for (const candidate of preview.candidates) {
    if (!candidate.eligible) excluded += 1;
  }
  return excluded;
}

/**
 * `2 of 3 targets usable for the anthropic endpoint`.
 *
 * Both numbers come from the server's own selection, so the sentence cannot claim a
 * target is usable when the kernel excluded it.
 */
export function describePreviewSummary(preview: RoutePreviewPayload): string {
  const usable = countUsableCandidates(preview);
  const total = preview.candidates.length;
  return `${usable} of ${total} target${total === 1 ? '' : 's'} usable for the ${
    preview.protocol
  } endpoint.`;
}

/** One label per selected target, in attempt order: `1. Anthropic · claude-sonnet-4`. */
export function describeAttemptSequence(preview: RoutePreviewPayload): string[] {
  return preview.selected.map(
    (target, index) =>
      `${index + 1}. ${target.providerName || 'unknown provider'} · ${target.upstreamModelId}`,
  );
}

/**
 * One excluded candidate, as `{ label, detail }`.
 *
 * `label` names the reason; `detail` is the server's own sentence (for example "provider
 * speaks openai, this endpoint speaks anthropic"), which is the only place the protocol
 * boundary is explained to an operator.
 */
export function describeExcludedCandidate(candidate: RoutePreviewCandidate): {
  label: string;
  detail: string;
} {
  const label = candidate.reason ? EXCLUSION_LABELS[candidate.reason] : 'Unavailable';
  const detail =
    candidate.message ??
    (candidate.reason === 'no_credential'
      ? NO_CREDENTIAL_DETAIL
      : 'The gateway would not route this endpoint to it.');
  return { label, detail };
}

/** The cooldown note of a candidate, or `null` when it is healthy. */
export function describeCandidateCooldown(candidate: RoutePreviewCandidate): string | null {
  if (!candidate.coolingDown) {
    if (candidate.consecutiveFailures === 0) return null;
    return `${candidate.consecutiveFailures} consecutive failure${
      candidate.consecutiveFailures === 1 ? '' : 's'
    }, no cooldown left`;
  }
  const until =
    candidate.cooldownUntil === null ? null : routeTimestampIso(candidate.cooldownUntil);
  const suffix = until === null ? '' : ` until ${formatDateTime(until)}`;
  return `Cooling down${suffix} (tried last, not removed)`;
}

/**
 * The prompt the route would inject, as a section body.
 *
 * A `null`/blank prompt is a real answer - "the body is forwarded untouched" - so it is
 * stated instead of being rendered as an empty box the operator could misread as a bug.
 */
export function describeEffectivePrompt(preview: RoutePreviewPayload): {
  injects: boolean;
  body: string;
} {
  const prompt = preview.effectiveSystemPrompt;
  if (prompt === null || prompt.trim().length === 0) {
    return { injects: false, body: NO_SYSTEM_PROMPT_LABEL };
  }
  return { injects: true, body: prompt };
}

/** Why a preview of a disabled route still shows a pool. */
export function describePreviewDisabledRoute(preview: RoutePreviewPayload): string | null {
  if (preview.enabled) return null;
  return 'This route is switched off: the relay would not match it, so no request reaches ' +
    'this pool until it is enabled.';
}

/* -------------------------------------------------------------------------- */
/* Failure wording                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Operator text for a refused or failed route request.
 *
 * A 403 means "your account is not an administrator" and is translated into the shell's
 * own sentence; every other failure keeps the server's readable rule text. The raw
 * response body never reaches this function - `ApiError` already carries only the
 * envelope's `message`.
 */
export function describeRouteFailure(error: unknown): string {
  if (isForbidden(error)) return ADMIN_REQUIRED_MESSAGE;
  return describeApiFailure(error);
}

/** Wrap anything the client threw into the `ApiError` shape the panels render. */
export function toRouteError(cause: unknown, fallback = ROUTES_FAILURE_MESSAGE): ApiError {
  if (cause instanceof ApiError) return cause;
  return new ApiError(cause instanceof Error ? cause.message : fallback, 0, 'network');
}

/** The body of the delete confirmation. */
export function describeDeleteConfirmation(route: ModelRoutePublic): string {
  return (
    `${route.displayName} (${route.publicModelId}) and its ${describeTargetSummary(route)} will ` +
    'be deleted. Its catalog entry is disabled rather than removed, so the tier grants you ' +
    'configured for this model survive.'
  );
}

/** What the operator is told after a successful save. */
export function describeSavedRoute(created: boolean): { title: string; description: string } {
  return created
    ? {
        title: 'Route created',
        description:
          'The public model name is live in the catalog and its tier grants start fully open.',
      }
    : {
        title: 'Route saved',
        description: 'The pool and its metadata are stored; the relay picks it up immediately.',
      };
}

/** What the operator is told after a successful delete. */
export function describeDeletedRoute(route: ModelRoutePublic): {
  title: string;
  description: string;
} {
  return {
    title: 'Route deleted',
    description:
      `${route.publicModelId} is no longer served and its catalog entry is disabled. ` +
      'Its tier grants were kept.',
  };
}
