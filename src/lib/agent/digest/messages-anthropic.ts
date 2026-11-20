import { AGENT_LIMITS } from '@/lib/agent/limits';
import { stripClientEnvelopes } from '@/lib/agent/digest/envelopes';
import { clip, singleLine } from '@/lib/agent/text';
import type { NeutralMessage, ToolCallSketch, ToolResultSketch } from '@/lib/agent/types';

type Block = Record<string, unknown>;

/** The role-agnostic result of reading one message; `blocks` feeds the `#remember` check. */
export interface ParsedMessage {
  message: NeutralMessage;
  /** Envelope-stripped text blocks in order (the last non-empty one drives `#remember`). */
  textBlocks: string[];
  fullText: string;
  /** The first text block exactly as received (user messages only), for tag statistics. */
  rawText: string;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const PREFERRED_ARG_KEYS = ['command', 'path', 'file_path', 'query', 'url', 'pattern'];

/** First string value of a tool input, preferring the keys that identify the action. */
export function sketchToolArg(input: unknown): string {
  if (typeof input === 'string') return clip(singleLine(input), AGENT_LIMITS.toolArgChars);
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  for (const key of PREFERRED_ARG_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) {
      return clip(singleLine(value), AGENT_LIMITS.toolArgChars);
    }
  }
  for (const value of Object.values(record)) {
    if (typeof value === 'string' && value.length > 0) {
      return clip(singleLine(value), AGENT_LIMITS.toolArgChars);
    }
  }
  return '';
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part === 'object' && part !== null ? str((part as Block).text) : ''))
    .filter((text) => text.length > 0)
    .join('\n');
}

function sketchResult(block: Block): ToolResultSketch {
  const text = resultText(block.content);
  return {
    id: str(block.tool_use_id) || null,
    isError: block.is_error === true,
    preview: clip(singleLine(text), AGENT_LIMITS.toolResultPreviewChars),
  };
}

function sketchCall(block: Block): ToolCallSketch {
  return { id: str(block.id) || null, name: str(block.name) || 'tool', arg: sketchToolArg(block.input) };
}

/** Read one Anthropic message (`content` is a string or an array of typed blocks). */
export function parseAnthropicMessage(raw: unknown): ParsedMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Block;
  const role = record.role === 'assistant' ? 'assistant' : record.role === 'user' ? 'user' : null;
  if (!role) return null;
  const toolCalls: ToolCallSketch[] = [];
  const toolResults: ToolResultSketch[] = [];
  const textBlocks: string[] = [];
  const { content } = record;
  let rawText = '';
  if (typeof content === 'string') {
    if (role === 'user') rawText = content;
    textBlocks.push(role === 'user' ? stripClientEnvelopes(content) : singleLine(content));
  } else if (Array.isArray(content)) {
    for (const entry of content) {
      if (typeof entry !== 'object' || entry === null) continue;
      const block = entry as Block;
      if (block.type === 'text') {
        const text = str(block.text);
        if (role === 'user' && rawText === '') rawText = text;
        textBlocks.push(role === 'user' ? stripClientEnvelopes(text) : singleLine(text));
      } else if (block.type === 'tool_use' && role === 'assistant') toolCalls.push(sketchCall(block));
      else if (block.type === 'tool_result') toolResults.push(sketchResult(block));
    }
  }
  const fullText = textBlocks.filter((text) => text.length > 0).join(' ').trim();
  const limit = role === 'user' ? AGENT_LIMITS.userTextChars : AGENT_LIMITS.assistantTextChars;
  const message: NeutralMessage = { role, text: clip(fullText, limit), toolCalls, toolResults };
  return { message, textBlocks, fullText, rawText };
}
