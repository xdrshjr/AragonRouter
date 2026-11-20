import { AGENT_HEADER, AGENT_LIMITS } from '@/lib/agent/limits';
import { parseJsonReply, SseReplyParser, type ParsedReply } from '@/lib/agent/tap-parsers';
import type { Protocol, TurnOutcome } from '@/lib/agent/types';

export interface TapContext {
  protocol: Protocol;
  stream: boolean;
  /** The `x-aragon-agent` value, or `null` when nothing was injected. */
  applied: string | null;
  /** Largest non-streaming body that is still parsed. */
  maxBytes?: number;
}

const EMPTY_REPLY: ParsedReply = { textTail: '', toolCalls: [], stopReason: null };

function outcomeOf(
  status: number,
  state: { complete: boolean; aborted: boolean },
  reply: ParsedReply,
): TurnOutcome {
  return { ...reply, status, complete: state.complete, aborted: state.aborted };
}

function withHeader(response: Response, applied: string | null, body: BodyInit | null): Response {
  const headers = new Headers(response.headers);
  if (applied) headers.set(AGENT_HEADER, applied);
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

function isEventStream(response: Response, ctx: TapContext): boolean {
  const type = response.headers.get('content-type') ?? '';
  return ctx.stream || type.includes('text/event-stream');
}

/**
 * A byte-exact observer (spec 5.5, RV-13): the client gets every upstream chunk unchanged and
 * before it is parsed; parsing is wrapped so it can never alter or delay the answer. Uses a
 * pull-based `ReadableStream` (not `TransformStream`) so `cancel` reliably reports a client
 * abort. No `clone()`: `tee` would buffer without bound behind a slow consumer.
 */
export function tapResponse(
  response: Response,
  ctx: TapContext,
  onDone: (outcome: TurnOutcome) => void,
): Response {
  const upstream = response.body;
  const failed = response.status < 200 || response.status >= 300;
  if (!upstream || failed) {
    onDone(outcomeOf(response.status, { complete: false, aborted: false }, EMPTY_REPLY));
    return withHeader(response, ctx.applied, upstream);
  }
  const sse = isEventStream(response, ctx) ? new SseReplyParser(ctx.protocol) : null;
  const limit = ctx.maxBytes ?? AGENT_LIMITS.responseBufferBytes;
  const chunks: Uint8Array[] = [];
  let buffered = 0;
  let overflow = false;
  let done = false;
  const reader = upstream.getReader();

  const finish = (complete: boolean, aborted: boolean): void => {
    if (done) return;
    done = true;
    let reply = EMPTY_REPLY;
    try {
      reply = sse ? sse.end() : overflow ? EMPTY_REPLY : parseBuffered(chunks, ctx.protocol);
    } catch {
      reply = EMPTY_REPLY;
    }
    const parsedOk = sse ? true : !overflow && reply !== EMPTY_REPLY;
    onDone(outcomeOf(response.status, { complete: complete && parsedOk, aborted }, reply));
  };

  const observe = (chunk: Uint8Array): void => {
    try {
      if (sse) sse.push(chunk);
      else if (buffered + chunk.byteLength <= limit) {
        chunks.push(chunk);
        buffered += chunk.byteLength;
      } else overflow = true;
    } catch {
      // never let observation affect the response
    }
  };

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done: finished, value } = await reader.read();
        if (finished) {
          controller.close();
          finish(true, false);
          return;
        }
        controller.enqueue(value);
        observe(value);
      } catch (error) {
        finish(false, true);
        controller.error(error);
      }
    },
    cancel(reason) {
      finish(false, true);
      reader.cancel(reason).catch(() => undefined);
    },
  });
  return withHeader(response, ctx.applied, body);
}

function parseBuffered(chunks: readonly Uint8Array[], protocol: Protocol): ParsedReply {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return parseJsonReply(protocol, new TextDecoder().decode(joined)) ?? EMPTY_REPLY;
}
