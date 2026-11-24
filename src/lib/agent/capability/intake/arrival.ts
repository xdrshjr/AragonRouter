import { taskTextOf } from '@/lib/agent/digest/messages';
import { CAPABILITY_LIMITS, MEMORY_COMMAND_PREFIXES } from '@/lib/agent/limits';
import { collapseWhitespace, sha256Hex } from '@/lib/agent/text';
import type { NeutralConversation } from '@/lib/agent/types';

export interface TaskArrival {
  /** Hash of the whole window text (at most 2400 characters): the per-conversation dedup key. */
  hash: string;
  /** The window of the new request (head 1600 + tail 800), envelopes already stripped. */
  text: string;
  /** `first`: the first task of the conversation; `followup`: a new ask in the middle of one. */
  kind: 'first' | 'followup';
}

const CJK = /[㐀-鿿]/g;
const SLASH_COMMAND = /^\/[A-Za-z][\w:-]*(?:\s|$)/;

/** Whole-sentence acknowledgements: they continue work, they do not start a task. */
const ACKNOWLEDGEMENTS: ReadonlySet<string> = new Set([
  'ok', 'okay', 'yes', 'y', 'continue', 'go on', 'proceed', 'thanks', 'thank you',
  '好的', '好', '继续', '可以', '嗯', '是的', '谢谢', '行',
]);

const EDGE_PUNCTUATION = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;

/** The arrival thresholds: the triage's defaults, or the menu's own (spec CG 4.3, CG-5). */
export interface ArrivalThreshold {
  minChars?: number;
  minCjkChars?: number;
}

function isSubstantial(text: string, threshold: ArrivalThreshold): boolean {
  const cjk = text.match(CJK)?.length ?? 0;
  const minChars = threshold.minChars ?? CAPABILITY_LIMITS.taskMinChars;
  const minCjkChars = threshold.minCjkChars ?? CAPABILITY_LIMITS.taskMinCjkChars;
  return text.trim().length >= minChars || cjk >= minCjkChars;
}

function isGatewayCommand(text: string): boolean {
  const head = text.trimStart();
  return SLASH_COMMAND.test(head) || MEMORY_COMMAND_PREFIXES.some((prefix) => head.startsWith(prefix.trim()));
}

function isAcknowledgement(text: string): boolean {
  return ACKNOWLEDGEMENTS.has(collapseWhitespace(text).replace(EDGE_PUNCTUATION, '').toLowerCase());
}

/**
 * Is this request a new task reaching the Agent (spec CA2 15.4.2)? Deterministic and cheap: only
 * a user-text tail qualifies, and only if it says something, is not a slash or memory command and
 * is not a bare "ok". A follow-up in the middle of a session counts, because "now add a
 * voice-over" is how people really talk; whether it needs a capability is the fast model's call.
 */
export function detectTaskArrival(
  conv: NeutralConversation,
  threshold: ArrivalThreshold = {},
): TaskArrival | null {
  if (conv.tailKind !== 'user_text') return null;
  const text = taskTextOf(conv);
  if (!isSubstantial(text, threshold) || isGatewayCommand(text) || isAcknowledgement(text)) return null;
  return {
    hash: sha256Hex(collapseWhitespace(text)).slice(0, 24),
    text,
    kind: conv.assistantTurns === 0 ? 'first' : 'followup',
  };
}
