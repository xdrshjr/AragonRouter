import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { NeutralConversation, ToolResultSketch } from '@/lib/agent/types';
import {
  CAPABILITY_IDS,
  JOB_ERROR_CODES,
  MEDIA_ERROR_CODES,
  type CapabilityId,
  type MediaFailureCode,
} from '@/lib/media/types';

/**
 * What the gateway should do about a media call that just failed (spec CG 4.4).
 *
 * `retry` is the one action the code table cannot hold: whether a failed call is worth repeating
 * is a per-call verdict ("did this byte leave the machine?"), not a property of the code, so it is
 * also produced from the error envelope's own `retryable` field (spec CG 4.7).
 */
export type FailureAction = 'recover' | 'escalate' | 'wait' | 'retry' | 'terminal' | 'silent';

export interface MediaFailure {
  /** The capability the failed call was for, when the failing text names it. */
  id: CapabilityId | null;
  /** The request-level code of the envelope, or the task-level code of a polled job (spec CG 4.7). */
  code: MediaFailureCode;
  action: FailureAction;
  /**
   * What the gateway itself said about this byte: `true` only when the request never reached the
   * upstream, so a retry is free and nothing was billed. Read from the envelope, never inferred
   * from the code (`upstream_unavailable` is four different situations).
   */
  retryable: boolean;
  /**
   * Seconds to wait before a retry, **when the client happened to inline one** (spec CG `P1-5`).
   * The real hint is the `Retry-After` response header (`api-helpers.ts`), which never reaches a
   * tool result, so this is `null` in practice; the wording must not depend on it.
   */
  retryAfterS: number | null;
  /** The `tool_use_id` of the failed result: the replay guard of the `retry` action (spec CG 4.7). */
  resultId: string | null;
}

/**
 * The classification of every media error code, exhaustively (spec CG 4.4): the 28 request-level
 * codes of `MEDIA_ERROR_CODES` plus the 6 task-level codes of `JOB_ERROR_CODES` — 33 codes, because
 * `invalid_provider_response` is both and appears here exactly once (a duplicated alternation would
 * also break `CODE_PATTERN`). A `Record` keyed by the union stops compiling the day a code is
 * added, which is how this table is told to grow (CG-INV-8): recover 1, escalate 10, wait 9,
 * terminal 7, silent 6 = the 33 codes. `retry` holds none: it is decided by the envelope.
 *
 * The task-level codes are the ones a polling `GET /api/v1/media/jobs/<job>` can show. Before this
 * table knew them they matched no pattern at all, so a failed job never produced a hint.
 *
 * `silent` also holds the four codes only an administrator can trigger (`confirm_required`,
 * `probe_throttled`, `conflict`, `scope_changed`): they are classified so the table stays
 * complete, but a client `tool_result` path never produces an injection from them (L-CG-7).
 */
export const FAILURE_ACTIONS: Record<MediaFailureCode, FailureAction> = {
  authentication_error: 'recover',
  invalid_request: 'escalate',
  text_too_long: 'escalate',
  request_too_large: 'escalate',
  asset_too_large: 'escalate',
  unsupported_media: 'escalate',
  content_rejected: 'escalate',
  not_found: 'escalate',
  /* ---- task-level: the provider ended the job, so the same body may need a change ---- */
  upstream_generation_failed: 'escalate',
  upstream_task_expired: 'escalate',
  local_deadline_exceeded: 'escalate',
  quota_exceeded: 'wait',
  too_many_inflight: 'wait',
  too_many_jobs: 'wait',
  upstream_rate_limited: 'wait',
  upstream_unavailable: 'wait',
  upstream_timeout: 'wait',
  invalid_provider_response: 'wait',
  egress_unavailable: 'wait',
  /** The file exists upstream: fetching it again is not a new generation (never re-bill it). */
  asset_download_failed: 'wait',
  tier_denied: 'terminal',
  capability_disabled: 'terminal',
  capability_not_configured: 'terminal',
  capability_unavailable: 'terminal',
  no_credential: 'terminal',
  storage_quota_exceeded: 'terminal',
  /**
   * `false` here is only the floor for an *answered* submission: the gateway may or may not have
   * received it, so resubmitting blindly would risk paying twice. An envelope that proves nothing
   * was sent carries `retryable: true` and becomes `retry` instead.
   */
  submission_unknown: 'terminal',
  invalid_cursor: 'silent',
  conflict: 'silent',
  job_already_finished: 'silent',
  probe_throttled: 'silent',
  confirm_required: 'silent',
  scope_changed: 'silent',
};

/** Every code one `"code":"…"` alternation must recognise, each exactly once. */
const MATCHABLE_CODES: readonly MediaFailureCode[] = [
  ...new Set<MediaFailureCode>([...MEDIA_ERROR_CODES, ...JOB_ERROR_CODES]),
];

/**
 * One `"code":"…"` alternation over the closed enumeration, built once. The error body is
 * `{ error: { message, code } }`, so the value sits next to the key and a substring match holds;
 * an escaped quote (`\"code\":`) keeps the same key/value adjacency (spec CG R-CG-12).
 */
const CODE_PATTERN = new RegExp(`"code"\\s*:\\s*"(${MATCHABLE_CODES.join('|')})"`);

/** The inline retry hint a client may have copied into its own error text; usually absent. */
const RETRY_AFTER_PATTERN = /"retryAfterS"\s*:\s*(\d{1,6})/;

/** The gateway's own verdict, written next to the code by `mediaFail` (spec CG 4.7). */
const RETRYABLE_PATTERN = /"retryable"\s*:\s*(true|false)/;

/** The capability a job body names about itself (`JobDto.capability`, spec CG 4.7). */
const CAPABILITY_PATTERN = new RegExp(`"capability"\\s*:\\s*"(${CAPABILITY_IDS.join('|')})"`);

/**
 * The part of one tool result the extractors read, or `null` when the cheap prefilter proves the
 * marker is absent. Bounded by `failureScanChars` (never the 160-character preview) and unescaped,
 * because a client may re-emit the body with its quotes escaped (`\"code\":`) (spec CG R-CG-12).
 */
function scanned(text: string, marker: string): string | null {
  if (!text.includes(marker)) return null;
  const head = text.slice(0, CAPABILITY_LIMITS.failureScanChars);
  return head.includes('\\"') ? head.replace(/\\"/g, '"') : head;
}

/**
 * The one media error code a text carries, read from the whole text (bounded by
 * `failureScanChars`). Sibling of `mediaTraceOf`, which does the same for a tool input: the
 * 160-character preview would hide a `code` that sits after a longer `message` (spec CG `P1-4`).
 */
export function mediaCodeOf(text: string): MediaFailureCode | undefined {
  // Cheap prefilter: most tool results never mention a code at all.
  const body = scanned(text, 'code');
  if (body === null) return undefined;
  const found = CODE_PATTERN.exec(body)?.[1];
  return found === undefined ? undefined : (found as MediaFailureCode);
}

/**
 * Whether the gateway said this call never reached the upstream (spec CG 4.7).
 *
 * Read at parse time for the same reason as the code: `mediaFail` writes `{ message, code,
 * ...extra }`, so `retryable` is the *last* field of the envelope and the first tool result of a
 * real session puts it past the 160-character preview (a shell echo alone is longer than that).
 * `undefined` means the envelope did not say, which is not the same as `false`.
 */
export function mediaRetryableOf(text: string): boolean | undefined {
  const body = scanned(text, 'retryable');
  if (body === null) return undefined;
  const found = RETRYABLE_PATTERN.exec(body)?.[1];
  return found === undefined ? undefined : found === 'true';
}

/**
 * The capability a job body names about itself (spec CG 4.7): `JobDto.capability` sits in the same
 * tool result as the code, which is the only source that cannot be wrong — `/media/jobs/` is
 * shared by every asynchronous capability, so the path can only ever name the first one.
 */
export function mediaCapabilityOf(text: string): CapabilityId | undefined {
  const body = scanned(text, 'capability');
  if (body === null) return undefined;
  const found = CAPABILITY_PATTERN.exec(body)?.[1];
  return found === undefined ? undefined : (found as CapabilityId);
}

/** The last message that carries tool results, or `null` when the conversation has none. */
function lastResults(conv: NeutralConversation): ToolResultSketch[] | null {
  for (let index = conv.messages.length - 1; index >= 0; index -= 1) {
    const message = conv.messages[index];
    if (message && message.toolResults.length > 0) return message.toolResults;
  }
  return null;
}

function retryAfterOf(text: string): number | null {
  const seconds = RETRY_AFTER_PATTERN.exec(text)?.[1];
  return seconds === undefined ? null : Number(seconds);
}

/**
 * Which capability the failing text names, in the order that cannot misattribute: the job's own
 * `"capability":"<id>"` first, then the endpoint the tool result prints. The order matters —
 * `/media/jobs/` is shared, so a path-only judgement is right today (one asynchronous capability)
 * and stably wrong the day a second one ships (spec CG 4.7).
 */
function capabilityOf(text: string): CapabilityId | null {
  const named = mediaCapabilityOf(text);
  if (named !== undefined) return named;
  return CAPABILITY_IDS.find((id) => text.includes(CAPABILITY_HINTS[id].pathFragment)) ?? null;
}

/**
 * Classify the media failure of the last tool result (spec CG 4.4). Deterministic, no IO, never
 * throws: an unrecognised shape is `null`, and a code outside the table is a build error.
 *
 * The code, the capability and the gateway's `retryable` verdict are read first from the
 * `ToolResultSketch` fields (extracted at parse time from the whole result text), then from the
 * preview itself, which is enough when the client inlines a short error body. Neither reads tool
 * arguments nor response bodies (CG-INV-5).
 */
export function classifyMediaFailure(conv: NeutralConversation): MediaFailure | null {
  const results = lastResults(conv);
  if (!results) return null;
  for (let index = results.length - 1; index >= 0; index -= 1) {
    const result = results[index];
    if (!result) continue;
    const code = result.mediaCode ?? mediaCodeOf(result.preview);
    if (!code) continue;
    const retryable = result.mediaRetryable ?? mediaRetryableOf(result.preview) ?? false;
    return {
      id: result.mediaCapability ?? capabilityOf(result.preview),
      code,
      action: retryable ? 'retry' : FAILURE_ACTIONS[code],
      retryable,
      retryAfterS: retryAfterOf(result.preview),
      resultId: result.id,
    };
  }
  return null;
}
