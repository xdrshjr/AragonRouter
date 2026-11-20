import { AGENT_LIMITS } from '@/lib/agent/limits';
import { clip, singleLine } from '@/lib/agent/text';
import type { Protocol, ToolCallSketch } from '@/lib/agent/types';

type Json = Record<string, unknown>;

export interface ParsedReply {
  textTail: string;
  toolCalls: ToolCallSketch[];
  stopReason: string | null;
}

const PARTIAL_ARG_CHARS = 600;
const ARG_KEYS = /"(?:command|path|file_path|query|url|pattern)"\s*:\s*"((?:[^"\\]|\\.)*)/;
const FIRST_STRING = /:\s*"((?:[^"\\]|\\.)*)/;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The identifying argument of a tool call from its (possibly partial) JSON text. */
export function argFromArguments(raw: string): string {
  if (!raw) return '';
  const match = ARG_KEYS.exec(raw) ?? FIRST_STRING.exec(raw);
  const value = match?.[1] ?? '';
  return clip(singleLine(value.replace(/\\"/g, '"').replace(/\\n/g, ' ')), AGENT_LIMITS.toolArgChars);
}

/** Mutable accumulator shared by the SSE and JSON readers. */
class ReplyBuilder {
  private text = '';
  private readonly calls = new Map<number, { id: string | null; name: string; args: string }>();
  stopReason: string | null = null;

  addText(chunk: string): void {
    if (!chunk) return;
    this.text += chunk;
    if (this.text.length > AGENT_LIMITS.responseTailChars * 2) {
      this.text = this.text.slice(-AGENT_LIMITS.responseTailChars);
    }
  }

  startCall(index: number, id: string | null, name: string): void {
    this.calls.set(index, { id, name: name || 'tool', args: '' });
  }

  addArgs(index: number, chunk: string): void {
    const call = this.calls.get(index) ?? { id: null, name: 'tool', args: '' };
    if (call.args.length < PARTIAL_ARG_CHARS) call.args += chunk;
    this.calls.set(index, call);
  }

  build(): ParsedReply {
    const toolCalls = [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => ({ id: call.id, name: call.name, arg: argFromArguments(call.args) }));
    return {
      textTail: this.text.slice(-AGENT_LIMITS.responseTailChars),
      toolCalls,
      stopReason: this.stopReason,
    };
  }
}

function applyAnthropicEvent(event: Json, reply: ReplyBuilder): void {
  const index = typeof event.index === 'number' ? event.index : 0;
  const block = isRecord(event.content_block) ? event.content_block : null;
  const delta = isRecord(event.delta) ? event.delta : null;
  if (event.type === 'content_block_start' && block?.type === 'tool_use') {
    reply.startCall(index, str(block.id) || null, str(block.name));
  } else if (event.type === 'content_block_delta' && delta) {
    if (delta.type === 'text_delta') reply.addText(str(delta.text));
    else if (delta.type === 'input_json_delta') reply.addArgs(index, str(delta.partial_json));
  } else if (event.type === 'message_delta' && delta && typeof delta.stop_reason === 'string') {
    reply.stopReason = delta.stop_reason;
  }
}

function applyOpenAiEvent(event: Json, reply: ReplyBuilder): void {
  const choice = Array.isArray(event.choices) && isRecord(event.choices[0]) ? event.choices[0] : null;
  if (!choice) return;
  const delta = isRecord(choice.delta) ? choice.delta : {};
  reply.addText(str(delta.content));
  if (Array.isArray(delta.tool_calls)) {
    for (const entry of delta.tool_calls) {
      if (!isRecord(entry)) continue;
      const index = typeof entry.index === 'number' ? entry.index : 0;
      const fn = isRecord(entry.function) ? entry.function : {};
      if (str(fn.name) || str(entry.id)) reply.startCall(index, str(entry.id) || null, str(fn.name));
      if (str(fn.arguments)) reply.addArgs(index, str(fn.arguments));
    }
  }
  if (typeof choice.finish_reason === 'string') reply.stopReason = choice.finish_reason;
}

/** Incremental `data:` line reader for an event stream; never throws. */
export class SseReplyParser {
  private readonly reply = new ReplyBuilder();
  private readonly decoder = new TextDecoder();
  private pending = '';

  constructor(private readonly protocol: Protocol) {}

  push(chunk: Uint8Array): void {
    this.pending += this.decoder.decode(chunk, { stream: true });
    if (this.pending.length > 1_000_000) this.pending = this.pending.slice(-1_000_000);
    let newline = this.pending.indexOf('\n');
    while (newline !== -1) {
      this.line(this.pending.slice(0, newline).replace(/\r$/, ''));
      this.pending = this.pending.slice(newline + 1);
      newline = this.pending.indexOf('\n');
    }
  }

  private line(line: string): void {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try {
      const event: unknown = JSON.parse(data);
      if (!isRecord(event)) return;
      if (this.protocol === 'anthropic') applyAnthropicEvent(event, this.reply);
      else applyOpenAiEvent(event, this.reply);
    } catch {
      // A malformed event is skipped: the tap only ever observes.
    }
  }

  end(): ParsedReply {
    this.line(this.pending.trim());
    this.pending = '';
    return this.reply.build();
  }
}

function anthropicReply(payload: Json): ParsedReply {
  const reply = new ReplyBuilder();
  const content = Array.isArray(payload.content) ? payload.content : [];
  content.forEach((block, index) => {
    if (!isRecord(block)) return;
    if (block.type === 'text') reply.addText(str(block.text));
    if (block.type === 'tool_use') {
      reply.startCall(index, str(block.id) || null, str(block.name));
      reply.addArgs(index, JSON.stringify(block.input ?? {}));
    }
  });
  reply.stopReason = str(payload.stop_reason) || null;
  return reply.build();
}

function openAiReply(payload: Json): ParsedReply {
  const reply = new ReplyBuilder();
  const choice = Array.isArray(payload.choices) && isRecord(payload.choices[0]) ? payload.choices[0] : null;
  const message = choice && isRecord(choice.message) ? choice.message : {};
  const content = message.content;
  reply.addText(typeof content === 'string' ? content : '');
  if (Array.isArray(message.tool_calls)) {
    message.tool_calls.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const fn = isRecord(entry.function) ? entry.function : {};
      reply.startCall(index, str(entry.id) || null, str(fn.name));
      reply.addArgs(index, str(fn.arguments));
    });
  }
  reply.stopReason = choice ? str(choice.finish_reason) || null : null;
  return reply.build();
}

/** Read a complete non-streaming reply; `null` when the body is not the expected JSON object. */
export function parseJsonReply(protocol: Protocol, text: string): ParsedReply | null {
  try {
    const payload: unknown = JSON.parse(text);
    if (!isRecord(payload)) return null;
    return protocol === 'anthropic' ? anthropicReply(payload) : openAiReply(payload);
  } catch {
    return null;
  }
}
