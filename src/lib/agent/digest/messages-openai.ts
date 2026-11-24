import { AGENT_LIMITS } from '@/lib/agent/limits';
import { stripClientEnvelopes } from '@/lib/agent/digest/envelopes';
import { looksLikeToolError } from '@/lib/agent/digest/tool-error';
import { mediaTraceOf, type ParsedMessage } from '@/lib/agent/digest/messages-anthropic';
import {
  mediaCapabilityOf,
  mediaCodeOf,
  mediaRetryableOf,
} from '@/lib/agent/capability/failure';
import { clip, singleLine } from '@/lib/agent/text';
import type { NeutralMessage, ToolCallSketch } from '@/lib/agent/types';

type Part = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** `developer` reads as `system`, the legacy `function` role as `tool`; others are ignored. */
function normalizeRole(role: unknown): NeutralMessage['role'] | null {
  if (role === 'user' || role === 'assistant' || role === 'tool' || role === 'system') return role;
  if (role === 'developer') return 'system';
  if (role === 'function') return 'tool';
  return null;
}

function contentParts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content
    .map((part) => (typeof part === 'object' && part !== null ? str((part as Part).text) : ''))
    .filter((text) => text.length > 0);
}

function sketchCalls(raw: unknown): ToolCallSketch[] {
  if (!Array.isArray(raw)) return [];
  const out: ToolCallSketch[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const call = entry as Part;
    const fn = typeof call.function === 'object' && call.function !== null ? (call.function as Part) : {};
    const media = mediaTraceOf(str(fn.arguments));
    out.push({
      id: str(call.id) || null,
      name: str(fn.name) || 'tool',
      arg: argFromJson(str(fn.arguments)),
      ...(media ? { media } : {}),
    });
  }
  return out;
}

function argFromJson(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    return sketchFirstString(parsed) || clip(singleLine(raw), AGENT_LIMITS.toolArgChars);
  } catch {
    return clip(singleLine(raw), AGENT_LIMITS.toolArgChars);
  }
}

function sketchFirstString(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  for (const key of ['command', 'path', 'file_path', 'query', 'url', 'pattern']) {
    const value = (input as Part)[key];
    if (typeof value === 'string' && value) return clip(singleLine(value), AGENT_LIMITS.toolArgChars);
  }
  for (const value of Object.values(input as Part)) {
    if (typeof value === 'string' && value) return clip(singleLine(value), AGENT_LIMITS.toolArgChars);
  }
  return '';
}

/** Read one OpenAI chat message. */
export function parseOpenAiMessage(raw: unknown): ParsedMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Part;
  const role = normalizeRole(record.role);
  if (!role) return null;
  const parts = contentParts(record.content);
  const textBlocks = parts.map((part) => (role === 'user' ? stripClientEnvelopes(part) : singleLine(part)));
  const fullText = textBlocks.filter((text) => text.length > 0).join(' ').trim();
  if (role === 'tool') {
    const full = parts.join('\n');
    const mediaCode = mediaCodeOf(full);
    const mediaRetryable = mediaCode === undefined ? undefined : mediaRetryableOf(full);
    const mediaCapability = mediaCode === undefined ? undefined : mediaCapabilityOf(full);
    const message: NeutralMessage = {
      role,
      text: '',
      toolCalls: [],
      toolResults: [
        {
          id: str(record.tool_call_id) || null,
          isError: looksLikeToolError(full),
          preview: clip(singleLine(parts.join(' ')), AGENT_LIMITS.toolResultPreviewChars),
          ...(mediaCode ? { mediaCode } : {}),
          ...(mediaRetryable === undefined ? {} : { mediaRetryable }),
          ...(mediaCapability ? { mediaCapability } : {}),
        },
      ],
    };
    return { message, textBlocks: [], fullText: '', rawText: '' };
  }
  const limit = role === 'user' ? AGENT_LIMITS.userTextChars : AGENT_LIMITS.assistantTextChars;
  const toolCalls = role === 'assistant' ? sketchCalls(record.tool_calls) : [];
  const message: NeutralMessage = { role, text: clip(fullText, limit), toolCalls, toolResults: [] };
  return { message, textBlocks, fullText, rawText: role === 'user' ? (parts[0] ?? '') : '' };
}
