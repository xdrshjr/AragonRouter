/**
 * C-TRACE: the vocabulary of the forensics layer.
 *
 * Every enum that reaches SQL lives here and nowhere else, because the three tables carry
 * `CHECK` constraints built from these very lists (spec §6.1). A second copy of "the valid
 * stages" inside a route handler is how a row that the database rejects gets written in
 * production and never in the test suite.
 */

/** Every stage of one inbound request, in the order they happen (spec §5.2). */
export const TRACE_STAGES = [
  'ingress',
  'guard',
  'agent_plan',
  'agent_fast',
  'agent_review',
  'agent_inject',
  'route',
  'upstream',
  'tap',
  'response',
  'persist',
] as const;

export type TraceStage = (typeof TRACE_STAGES)[number];

/** The roles a stored body can take (spec §6.1). */
export const TRACE_BODY_ROLES = [
  'request',
  'request_rewritten',
  'injection',
  'response',
  'response_tail',
  'fast_request',
  'fast_response',
  'review_prompt',
  'review_reply',
  'plan_draft',
] as const;

export type TraceBodyRole = (typeof TRACE_BODY_ROLES)[number];

/** How one span ended. Never written to `request_traces.capture_state` (spec RV-14). */
export const TRACE_OUTCOMES = ['ok', 'skipped', 'failed', 'truncated', 'aborted', 'denied'] as const;

export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

/** The lifecycle of a whole trace. Only `finishTrace()` writes it (spec RV-14). */
export const TRACE_CAPTURE_STATES = ['open', 'closed', 'partial', 'aborted', 'failed'] as const;

export type TraceCaptureState = (typeof TRACE_CAPTURE_STATES)[number];

/** How much of a request is captured (spec §5.3). */
export const TRACE_CAPTURE_MODES = ['off', 'meta', 'full'] as const;

export type TraceCaptureMode = (typeof TRACE_CAPTURE_MODES)[number];

/** The per-model override (`agent_model_policies.trace_capture`), `inherit` = use the global. */
export const TRACE_CAPTURE_OVERRIDES = ['inherit', 'off', 'meta', 'full'] as const;

export type TraceCaptureOverride = (typeof TRACE_CAPTURE_OVERRIDES)[number];

/** True when `value` is one of the stages above; used to validate request input. */
export function isTraceStage(value: string): value is TraceStage {
  return (TRACE_STAGES as readonly string[]).includes(value);
}

export function isTraceBodyRole(value: string): value is TraceBodyRole {
  return (TRACE_BODY_ROLES as readonly string[]).includes(value);
}

export function isTraceCaptureState(value: string): value is TraceCaptureState {
  return (TRACE_CAPTURE_STATES as readonly string[]).includes(value);
}

export function isTraceCaptureMode(value: string): value is TraceCaptureMode {
  return (TRACE_CAPTURE_MODES as readonly string[]).includes(value);
}

export function isTraceCaptureOverride(value: string): value is TraceCaptureOverride {
  return (TRACE_CAPTURE_OVERRIDES as readonly string[]).includes(value);
}

/**
 * One `part` of a body holds at most this many bytes.
 *
 * Not an environment variable on purpose: it is a storage detail of the recorder, and an
 * operator who lowered it would multiply rows without gaining anything (spec §6.4 lists
 * exactly seven variables, and this is not one of them).
 */
export const TRACE_BODY_PART_BYTES = 32 * 1024;

/**
 * The redaction rule set this build writes with.
 *
 * Bumped whenever `redact.ts` learns a new pattern, so an administrator reading a stored
 * body knows which generation of the rules produced it (spec §9.1).
 */
export const TRACE_REDACTION_VERSION = 1;

/**
 * Deterministic sampling (spec RV-10).
 *
 * `created_at % 100` is not uniform for a millisecond timestamp - requests that arrive in
 * the same second land in a correlated bucket, so the gateway captures a burst and then
 * nothing at all. The first two hex digits of a CSPRNG trace id are uniform over `[0, 255]`,
 * and the answer for one trace never changes, which is what makes the decision reproducible.
 */
export function shouldSample(traceId: string, percent: number): boolean {
  if (!Number.isFinite(percent) || percent <= 0) return false;
  if (percent >= 100) return true;
  const bucket = Number.parseInt(traceId.slice(0, 2), 16);
  // A non-hex id is not a trace id at all: capture nothing rather than invent a decision.
  if (!Number.isFinite(bucket)) return false;
  // Scale the 0-255 bucket onto the percentage. `bucket % 100` looks equivalent but is not:
  // buckets 0-55 then occur three times and 56-99 twice, so 50% would capture ~66% of traffic.
  return bucket < (percent / 100) * 256;
}

/**
 * Resolve the effective capture mode: the per-model override wins over the global one.
 *
 * A model policy of `inherit` (or a missing policy) falls through to `TRACE_CAPTURE_MODE`,
 * which is the documented order in spec §5.3.
 */
export function resolveCaptureMode(
  override: TraceCaptureOverride | null | undefined,
  global: TraceCaptureMode,
): TraceCaptureMode {
  if (override === 'off' || override === 'meta' || override === 'full') return override;
  return global;
}
