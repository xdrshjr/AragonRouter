import { AGENT_LIMITS } from '@/lib/agent/limits';
import { clip } from '@/lib/agent/text';
import type {
  NeutralConversation,
  NeutralMessage,
  ToolResultSketch,
  TurnFrame,
  TurnFrameTool,
  TurnOutcome,
} from '@/lib/agent/types';

/** Results that follow one assistant message, up to the next assistant message. */
function followingResults(messages: readonly NeutralMessage[], from: number): ToolResultSketch[] {
  const results: ToolResultSketch[] = [];
  for (let index = from + 1; index < messages.length; index += 1) {
    const message = messages[index] as NeutralMessage;
    if (message.role === 'assistant') break;
    results.push(...message.toolResults);
  }
  return results;
}

/** Match a call to its result by id, else by position among the unmatched results. */
function failureOf(
  call: { id: string | null },
  position: number,
  results: readonly ToolResultSketch[],
): boolean {
  const byId = call.id ? results.find((result) => result.id === call.id) : undefined;
  return (byId ?? (call.id ? undefined : results[position]))?.isError === true;
}

function frameFor(message: NeutralMessage, index: number, results: ToolResultSketch[]): TurnFrame {
  const tools: TurnFrameTool[] = message.toolCalls.map((call, position) => ({
    name: call.name,
    arg: clip(call.arg, AGENT_LIMITS.toolArgChars),
    isError: failureOf(call, position, results),
    pending: false,
  }));
  return { index, textTail: tail(message.text), tools };
}

function tail(text: string): string {
  const limit = AGENT_LIMITS.turnTailChars;
  return text.length <= limit ? text : text.slice(text.length - limit);
}

/**
 * One frame per assistant message (its tools, failure flags taken from the results that
 * followed), plus a final frame for the response being finished now whose tools are
 * `pending` because the client has not run them yet. Never carries tool result bodies.
 */
export function buildFrames(conv: NeutralConversation, outcome: TurnOutcome | null): TurnFrame[] {
  const frames: TurnFrame[] = [];
  conv.messages.forEach((message, position) => {
    if (message.role !== 'assistant') return;
    frames.push(frameFor(message, frames.length + 1, followingResults(conv.messages, position)));
  });
  if (outcome) {
    frames.push({
      index: frames.length + 1,
      textTail: tail(outcome.textTail),
      tools: outcome.toolCalls.map((call) => ({
        name: call.name,
        arg: clip(call.arg, AGENT_LIMITS.toolArgChars),
        isError: false,
        pending: true,
      })),
    });
  }
  return frames;
}

/** True when any completed tool of the most recent sealed frame failed. */
export function lastSealedToolFailed(frames: readonly TurnFrame[]): boolean {
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index] as TurnFrame;
    if (frame.tools.some((tool) => tool.pending)) continue;
    return frame.tools.some((tool) => tool.isError);
  }
  return false;
}
