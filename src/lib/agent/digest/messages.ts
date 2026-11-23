import { AGENT_LIMITS, CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { parseAnthropicMessage, type ParsedMessage } from '@/lib/agent/digest/messages-anthropic';
import { unknownTags } from '@/lib/agent/digest/unknown-tags';
import { parseOpenAiMessage } from '@/lib/agent/digest/messages-openai';
import { clip, clipMiddle } from '@/lib/agent/text';
import type { NeutralConversation, NeutralMessage, Protocol, TailKind } from '@/lib/agent/types';

export type {
  NeutralConversation,
  NeutralMessage,
  TailKind,
  ToolCallSketch,
  ToolResultSketch,
} from '@/lib/agent/types';

/** Past this many messages only the first user message and the last 40 are read. */
const FULL_PARSE_LIMIT = 200;

type MessageParser = (raw: unknown) => ParsedMessage | null;

function parserFor(protocol: Protocol): MessageParser {
  return protocol === 'anthropic' ? parseAnthropicMessage : parseOpenAiMessage;
}

function roleOf(raw: unknown): unknown {
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).role : undefined;
}

/** Which raw messages are worth reading: everything, or goal + tail for very long sessions. */
function selectMessages(raw: readonly unknown[]): unknown[] {
  if (raw.length <= FULL_PARSE_LIMIT) return [...raw];
  const tailStart = raw.length - AGENT_LIMITS.maxParsedMessages;
  const firstUser = raw.findIndex((message) => roleOf(message) === 'user');
  const head = firstUser >= 0 && firstUser < tailStart ? [raw[firstUser]] : [];
  return [...head, ...raw.slice(tailStart)];
}

function tailKindOf(last: ParsedMessage | undefined): TailKind {
  if (!last) return 'empty';
  const { role, toolResults } = last.message;
  if (role === 'tool') return 'tool_result';
  if (role === 'assistant') return 'assistant';
  if (role === 'user') return toolResults.length > 0 ? 'tool_result' : 'user_text';
  return 'empty';
}

function lastNonEmpty(blocks: readonly string[]): string {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block) return block;
  }
  return '';
}

/**
 * The new task as typed, head and tail kept (spec CA2 15.4.3). Only a user-text tail is a task
 * arrival, so every other request skips the slice.
 */
function readTaskText(tail: ParsedMessage | undefined): string {
  if (!tail || tailKindOf(tail) !== 'user_text') return '';
  const { taskHeadChars, taskTailChars } = AGENT_LIMITS;
  return clipMiddle(lastNonEmpty(tail.textBlocks), taskHeadChars, taskTailChars);
}

/** The task text of a conversation; a hand-written fixture without `taskText` reads `lastUserBlock`. */
export function taskTextOf(conv: NeutralConversation): string {
  return conv.taskText ?? conv.lastUserBlock;
}

/** Statistics must never be able to break parsing. */
function noteTailTags(rawText: string): void {
  try {
    unknownTags().note(rawText);
  } catch {
    // best-effort observation only
  }
}

function hasToolsDeclared(body: Record<string, unknown>): boolean {
  return Array.isArray(body.tools) && body.tools.length > 0;
}

function declaredToolName(entry: unknown): string | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.name === 'string') return record.name;
  const fn = record.function;
  if (typeof fn === 'object' && fn !== null) {
    const name = (fn as Record<string, unknown>).name;
    return typeof name === 'string' ? name : null;
  }
  return null;
}

/**
 * The tool names the client declared (`tools`, or the legacy OpenAI `functions`) followed by
 * the ones it already called: some clients do not repeat their declarations. Deduplicated and
 * bounded, because the names only feed the executor classification.
 */
function collectToolNames(body: Record<string, unknown>, messages: readonly NeutralMessage[]): string[] {
  const declared = [body.tools, body.functions].flatMap((list) =>
    Array.isArray(list) ? list.map(declaredToolName) : [],
  );
  const called = messages.flatMap((message) => message.toolCalls.map((call) => call.name));
  const names = new Set<string>();
  for (const name of [...declared, ...called]) {
    if (names.size >= CAPABILITY_LIMITS.toolNamesMax) break;
    if (typeof name === 'string' && name.length > 0) {
      names.add(name.slice(0, CAPABILITY_LIMITS.toolNameMax));
    }
  }
  return [...names];
}

/**
 * Read a request body into the protocol-neutral conversation every later stage consumes
 * (spec 5.2.1). Returns `null` when `messages` is not an array: request validity is the
 * upstream's business, not ours to invent a 400 for.
 */
export function parseConversation(
  protocol: Protocol,
  body: Record<string, unknown>,
): NeutralConversation | null {
  const raw = body.messages;
  if (!Array.isArray(raw)) return null;
  const parse = parserFor(protocol);
  const parsed: ParsedMessage[] = [];
  for (const entry of selectMessages(raw)) {
    const message = parse(entry);
    if (message) parsed.push(message);
  }
  const users = parsed.filter((item) => item.message.role === 'user' && item.fullText.length > 0);
  const firstUser = users[0];
  const lastUser = users[users.length - 1];
  const messages = parsed.map((item) => item.message);
  const tail = parsed[parsed.length - 1];
  // `#remember` is judged on the tail message only: an older message must never re-trigger it.
  const tailBlocks = tail?.message.role === 'user' ? tail.textBlocks : [];
  if (tail?.message.role === 'user') noteTailTags(tail.rawText);
  return {
    protocol,
    messages,
    goal: clip(firstUser?.fullText ?? '', AGENT_LIMITS.goalChars),
    lastUserText: clip(lastUser?.fullText ?? '', AGENT_LIMITS.lastUserChars),
    lastUserBlock: clip(lastNonEmpty(tailBlocks), AGENT_LIMITS.lastUserChars),
    taskText: readTaskText(tail),
    tailKind: tailKindOf(tail),
    hasTools:
      hasToolsDeclared(body) ||
      messages.some((message) => message.toolCalls.length > 0 || message.toolResults.length > 0),
    toolNames: collectToolNames(body, messages),
    assistantTurns: messages.filter((message) => message.role === 'assistant').length,
  };
}
