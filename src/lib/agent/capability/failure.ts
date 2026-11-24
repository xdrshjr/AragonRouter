import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { NeutralConversation, ToolResultSketch } from '@/lib/agent/types';
import {
  CAPABILITY_IDS,
  MEDIA_ERROR_CODES,
  type CapabilityId,
  type MediaErrorCode,
} from '@/lib/media/types';

/** What the gateway should do about a media call that just failed (spec CG 4.4). */
export type FailureAction = 'recover' | 'escalate' | 'wait' | 'terminal' | 'silent';

export interface MediaFailure {
  /** The capability the failed call was for, when the failing line names it. */
  id: CapabilityId | null;
  code: MediaErrorCode;
  action: FailureAction;
  /**
   * Seconds to wait before a retry, **when the client happened to inline one** (spec CG `P1-5`).
   * The real hint is the `Retry-After` response header (`api-helpers.ts`), which never reaches a
   * tool result, so this is `null` in practice; the wording must not depend on it.
   */
  retryAfterS: number | null;
}

/**
 * The classification of every media error code, exhaustively (spec CG 4.4). A `Record` keyed by
 * `MediaErrorCode` stops compiling the day a code is added, which is how this table is told to
 * grow (CG-INV-8): recover 1, escalate 7, wait 8, terminal 6, silent 6 = the 28 codes.
 *
 * `silent` also holds the four codes only an administrator can trigger (`confirm_required`,
 * `probe_throttled`, `conflict`, `scope_changed`): they are classified so the table stays
 * complete, but a client `tool_result` path never produces an injection from them (L-CG-7).
 */
export const FAILURE_ACTIONS: Record<MediaErrorCode, FailureAction> = {
  authentication_error: 'recover',
  invalid_request: 'escalate',
  text_too_long: 'escalate',
  request_too_large: 'escalate',
  asset_too_large: 'escalate',
  unsupported_media: 'escalate',
  content_rejected: 'escalate',
  not_found: 'escalate',
  quota_exceeded: 'wait',
  too_many_inflight: 'wait',
  too_many_jobs: 'wait',
  upstream_rate_limited: 'wait',
  upstream_unavailable: 'wait',
  upstream_timeout: 'wait',
  invalid_provider_response: 'wait',
  egress_unavailable: 'wait',
  tier_denied: 'terminal',
  capability_disabled: 'terminal',
  capability_not_configured: 'terminal',
  capability_unavailable: 'terminal',
  no_credential: 'terminal',
  storage_quota_exceeded: 'terminal',
  invalid_cursor: 'silent',
  conflict: 'silent',
  job_already_finished: 'silent',
  probe_throttled: 'silent',
  confirm_required: 'silent',
  scope_changed: 'silent',
};

/**
 * One `"code":"…"` alternation over the closed enumeration, built once. The error body is
 * `{ error: { message, code } }`, so the value sits next to the key and a substring match holds;
 * an escaped quote (`\"code\":`) keeps the same key/value adjacency (spec CG R-CG-12).
 */
const CODE_PATTERN = new RegExp(`"code"\\s*:\\s*"(${MEDIA_ERROR_CODES.join('|')})"`);

/** The inline retry hint a client may have copied into its own error text; usually absent. */
const RETRY_AFTER_PATTERN = /"retryAfterS"\s*:\s*(\d{1,6})/;

/**
 * The one media error code a text carries, read from the whole text (bounded by
 * `failureScanChars`). Sibling of `mediaTraceOf`, which does the same for a tool input: the
 * 160-character preview would hide a `code` that sits after a longer `message` (spec CG `P1-4`).
 */
export function mediaCodeOf(text: string): MediaErrorCode | undefined {
  // Cheap prefilter: most tool results never mention a code at all.
  if (!text.includes('code')) return undefined;
  const scanned = text.slice(0, CAPABILITY_LIMITS.failureScanChars);
  // A client may re-emit the body with its quotes escaped (`\"code\":`) (spec CG R-CG-12).
  const unwrapped = scanned.includes('\\"') ? scanned.replace(/\\"/g, '"') : scanned;
  const found = CODE_PATTERN.exec(unwrapped)?.[1];
  return found === undefined ? undefined : (found as MediaErrorCode);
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

/** Which capability the failing text names, read from the endpoint a call prints. */
function capabilityOf(text: string): CapabilityId | null {
  return CAPABILITY_IDS.find((id) => text.includes(CAPABILITY_HINTS[id].pathFragment)) ?? null;
}

/**
 * Classify the media failure of the last tool result (spec CG 4.4). Deterministic, no IO, never
 * throws: an unrecognised shape is `null`, and a code outside the table is a build error.
 *
 * The code is read first from `ToolResultSketch.mediaCode` (extracted at parse time from the whole
 * result text), then from the preview itself, which is enough when the client inlines a short
 * error body. Neither reads tool arguments nor response bodies (CG-INV-5).
 */
export function classifyMediaFailure(conv: NeutralConversation): MediaFailure | null {
  const results = lastResults(conv);
  if (!results) return null;
  for (let index = results.length - 1; index >= 0; index -= 1) {
    const result = results[index];
    if (!result) continue;
    const code = result.mediaCode ?? mediaCodeOf(result.preview);
    if (!code) continue;
    return {
      id: capabilityOf(result.preview),
      code,
      action: FAILURE_ACTIONS[code],
      retryAfterS: retryAfterOf(result.preview),
    };
  }
  return null;
}
