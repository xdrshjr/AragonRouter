import { sha256Hex } from '@/lib/agent/text';
import type { NeutralConversation, NeutralMessage } from '@/lib/agent/types';

const KEY_HEX_CHARS = 16;
const FIRST_USER_CHARS = 2000;
const MESSAGE_TEXT_CHARS = 500;
const SEPARATOR = '\u001f';

/**
 * Stable bucket id of a conversation (spec 5.2.2): the key, the first user message and the
 * optional client hint. It only buckets counters and single-flight; it never authorises.
 * Returns `null` when the conversation has no user message.
 */
export function conversationKey(
  apiKeyId: string,
  conv: NeutralConversation,
  hint: string | null,
): string | null {
  const first = conv.messages.find((message) => message.role === 'user');
  if (!first) return null;
  const material = [apiKeyId, first.text.slice(0, FIRST_USER_CHARS), hint ?? ''].join('|');
  return sha256Hex(material).slice(0, KEY_HEX_CHARS);
}

function describeMessage(message: NeutralMessage): string {
  const calls = message.toolCalls.map((call) => `${call.id ?? ''}:${call.name}`).join(',');
  const results = message.toolResults.map((result) => result.id ?? '').join(',');
  return [message.role, message.text.slice(0, MESSAGE_TEXT_CHARS), calls, results].join('|');
}

/**
 * Hash of `messages[0..count)`. A review remembers the hash of the history that existed when
 * it was written; the next request proves it continues that history by reproducing it.
 */
export function prefixHash(messages: readonly NeutralMessage[], count: number): string {
  const bounded = Math.max(0, Math.min(count, messages.length));
  const parts: string[] = [];
  for (let index = 0; index < bounded; index += 1) {
    parts.push(describeMessage(messages[index] as NeutralMessage));
  }
  return sha256Hex(parts.join(SEPARATOR)).slice(0, KEY_HEX_CHARS);
}
