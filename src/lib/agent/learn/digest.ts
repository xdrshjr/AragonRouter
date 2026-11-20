import { AGENT_LIMITS } from '@/lib/agent/limits';
import { clip, singleLine } from '@/lib/agent/text';
import type { NeutralConversation, NeutralMessage } from '@/lib/agent/types';

/** Result flags by tool call id: the only thing the learner learns about a tool result. */
function failureIds(conv: NeutralConversation): Set<string> {
  const failed = new Set<string>();
  for (const message of conv.messages) {
    for (const result of message.toolResults) if (result.isError && result.id) failed.add(result.id);
  }
  return failed;
}

function frameLine(message: NeutralMessage, failed: Set<string>): string | null {
  if (message.role === 'user') {
    const text = singleLine(message.text);
    return text ? `User: ${clip(text, AGENT_LIMITS.userTextChars)}` : null;
  }
  if (message.role !== 'assistant' || message.toolCalls.length === 0) return null;
  const tools = message.toolCalls.map((call) => {
    const flag = call.id && failed.has(call.id) ? ' FAILED' : '';
    return `${call.name}${flag}`;
  });
  return `Assistant tools: ${tools.join(', ')}`;
}

/**
 * Bounded learner input (spec 5.10.2, RV-3): the goal, the last six frames and the names of
 * entries the user already has. A frame holds only the user's own (envelope-stripped) text,
 * or tool names with a FAILED flag. Assistant prose and tool-result bodies never appear:
 * both can carry text copied from a web page or a file, which would let a hostile page
 * write into the user's permanent library.
 */
export function buildLearnDigest(conv: NeutralConversation, existingNames: readonly string[]): string {
  const failed = failureIds(conv);
  const frames = conv.messages
    .map((message) => frameLine(message, failed))
    .filter((line): line is string => line !== null)
    .slice(-AGENT_LIMITS.learnFrames);
  const names = existingNames.map((name) => singleLine(name)).filter(Boolean).slice(0, 8);
  const parts = [`Goal: ${clip(singleLine(conv.goal), AGENT_LIMITS.goalChars)}`, 'Recent turns:', ...frames];
  if (names.length > 0) parts.push(`Existing entries (names only): ${names.join('; ')}`);
  return clip(parts.join('\n'), AGENT_LIMITS.learnDigestMaxChars);
}
