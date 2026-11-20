import type { Placement } from '@/lib/agent/types';
import type { Protocol } from '@/lib/types';

export type { Placement };
type Json = Record<string, unknown>;

export type TailResult =
  | { ok: true; body: Json }
  | { ok: false; reason: 'no_user_tail' | 'already_injected' };

const MARKER = '<aragon_agent';

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textBlock(text: string): Json {
  return { type: 'text', text };
}

/** True when the message (or system entry) already carries an envelope of ours. */
function containsMarker(value: unknown): boolean {
  if (typeof value === 'string') return value.includes(MARKER);
  if (Array.isArray(value)) return value.some(containsMarker);
  if (isRecord(value)) return containsMarker(value.text) || containsMarker(value.content);
  return false;
}

function withMessages(body: Json, messages: unknown[]): Json {
  return { ...body, messages };
}

function appendToContent(content: unknown, block: string, protocol: Protocol): unknown {
  if (Array.isArray(content)) return [...content, textBlock(block)];
  const original = typeof content === 'string' ? content : '';
  if (protocol === 'openai') return original.length > 0 ? `${original}\n\n${block}` : block;
  return [textBlock(original), textBlock(block)];
}

function injectIntoTail(protocol: Protocol, body: Json, block: string): TailResult {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const last: unknown = messages[messages.length - 1];
  if (!isRecord(last)) return { ok: false, reason: 'no_user_tail' };
  if (last.role === 'user') {
    if (containsMarker(last.content)) return { ok: false, reason: 'already_injected' };
    const updated = { ...last, content: appendToContent(last.content, block, protocol) };
    return { ok: true, body: withMessages(body, [...messages.slice(0, -1), updated]) };
  }
  if (protocol === 'openai' && (last.role === 'tool' || last.role === 'function')) {
    return { ok: true, body: withMessages(body, [...messages, { role: 'user', content: block }]) };
  }
  return { ok: false, reason: 'no_user_tail' };
}

function injectIntoSystem(protocol: Protocol, body: Json, block: string): TailResult {
  if (protocol === 'openai') {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last: unknown = messages[messages.length - 1];
    if (containsMarker(last)) return { ok: false, reason: 'already_injected' };
    return { ok: true, body: withMessages(body, [...messages, { role: 'system', content: block }]) };
  }
  if (containsMarker(body.system)) return { ok: false, reason: 'already_injected' };
  const existing = body.system;
  const blocks = Array.isArray(existing)
    ? [...existing, textBlock(block)]
    : typeof existing === 'string' && existing.length > 0
      ? [textBlock(existing), textBlock(block)]
      : [textBlock(block)];
  return { ok: true, body: { ...body, system: blocks } };
}

/**
 * Place the envelope in a request without touching the caller's object (spec 5.4.3): tail
 * placement appends to the last user message (a text block after any `tool_result` blocks, so
 * cached prefixes stay byte-identical); system placement is the fallback for upstreams that
 * reject a trailing user turn. Only the changed message and the containers above it are copied.
 */
export function injectEnvelope(
  protocol: Protocol,
  body: Json,
  block: string,
  placement: Placement,
): TailResult {
  return placement === 'system'
    ? injectIntoSystem(protocol, body, block)
    : injectIntoTail(protocol, body, block);
}
