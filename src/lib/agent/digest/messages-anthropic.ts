import {
  mediaCapabilityOf,
  mediaCodeOf,
  mediaRetryableOf,
} from '@/lib/agent/capability/failure';
import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import { AGENT_LIMITS, CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { stripClientEnvelopes } from '@/lib/agent/digest/envelopes';
import { clip, singleLine } from '@/lib/agent/text';
import type {
  CapabilityId,
  NeutralMessage,
  ToolCallSketch,
  ToolResultSketch,
} from '@/lib/agent/types';
import { CAPABILITY_IDS } from '@/lib/media/types';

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
  const mediaCode = mediaCodeOf(text);
  // Read only when a code was found: the whole point of the three fields is that the 160-character
  // preview cannot hold them, so they are extracted from the untruncated text or not at all.
  const mediaRetryable = mediaCode === undefined ? undefined : mediaRetryableOf(text);
  const mediaCapability = mediaCode === undefined ? undefined : mediaCapabilityOf(text);
  return {
    id: str(block.tool_use_id) || null,
    isError: block.is_error === true,
    preview: clip(singleLine(text), AGENT_LIMITS.toolResultPreviewChars),
    ...(mediaCode ? { mediaCode } : {}),
    ...(mediaRetryable === undefined ? {} : { mediaRetryable }),
    ...(mediaCapability ? { mediaCapability } : {}),
  };
}

const MEDIA_MARK = '/media/';

/**
 * Which capability endpoints a tool input names, read from the whole input rather than the
 * clipped `arg` (spec CA2 15.4.3, D-CA2-10): a command that puts a 168-character pass before the
 * URL has its endpoint past the 120th character. Scripts written with `Write` count as well.
 * The common case, no `/media/` anywhere, costs one failed `includes`.
 */
export function mediaTraceOf(input: unknown): CapabilityId[] | undefined {
  const text = typeof input === 'string' ? input : safeStringify(input);
  const scanned = text.slice(0, CAPABILITY_LIMITS.mediaTraceScanBytes);
  if (!scanned.includes(MEDIA_MARK)) return undefined;
  const found = CAPABILITY_IDS.filter((id) => scanned.includes(CAPABILITY_HINTS[id].pathFragment));
  return found.length > 0 ? found : undefined;
}

function safeStringify(input: unknown): string {
  try {
    return JSON.stringify(input) ?? '';
  } catch {
    return '';
  }
}

function sketchCall(block: Block): ToolCallSketch {
  const media = mediaTraceOf(block.input);
  return {
    id: str(block.id) || null,
    name: str(block.name) || 'tool',
    arg: sketchToolArg(block.input),
    ...(media ? { media } : {}),
  };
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
