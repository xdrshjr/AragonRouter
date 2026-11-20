import type { NeutralConversation, NeutralMessage } from '@/lib/agent/types';

/** What one mid-loop request tells about how the agent is doing (spec P2-11.3). */
export interface RequestMeasure {
  toolResults: number;
  toolErrors: number;
  repeatedCall: 0 | 1;
}

/** A call counts as "stuck in a loop" once the same (name, arg) was already made this often. */
const REPEAT_THRESHOLD = 2;

/** The trailing run of messages that carry tool results (Anthropic: one; OpenAI: many `tool`). */
function trailingResultStart(messages: readonly NeutralMessage[]): number {
  let start = messages.length;
  while (start > 0 && (messages[start - 1] as NeutralMessage).toolResults.length > 0) start -= 1;
  return start;
}

function callKey(name: string, arg: string): string {
  return `${name}\u001f${arg}`;
}

function repeatedBefore(messages: readonly NeutralMessage[], at: number): 0 | 1 {
  const issuer = messages[at - 1];
  if (!issuer || issuer.role !== 'assistant' || issuer.toolCalls.length === 0) return 0;
  const seen = new Map<string, number>();
  for (let index = 0; index < at - 1; index += 1) {
    const message = messages[index] as NeutralMessage;
    if (message.role !== 'assistant') continue;
    for (const call of message.toolCalls) {
      const key = callKey(call.name, call.arg);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  const repeated = issuer.toolCalls.some(
    (call) => (seen.get(callKey(call.name, call.arg)) ?? 0) >= REPEAT_THRESHOLD,
  );
  return repeated ? 1 : 0;
}

/**
 * Pure and linear in the (at most 40) parsed messages. Only requests in the middle of an agent
 * loop are measured: a first tool call cannot have been influenced by any advice yet.
 */
export function measureRequest(conv: NeutralConversation): RequestMeasure | null {
  if (conv.tailKind !== 'tool_result' || conv.assistantTurns < 2) return null;
  const start = trailingResultStart(conv.messages);
  let toolResults = 0;
  let toolErrors = 0;
  for (const message of conv.messages.slice(start)) {
    for (const result of message.toolResults) {
      toolResults += 1;
      if (result.isError) toolErrors += 1;
    }
  }
  if (toolResults === 0) return null;
  return { toolResults, toolErrors, repeatedCall: repeatedBefore(conv.messages, start) };
}
