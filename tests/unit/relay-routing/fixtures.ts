import { vi } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { createRoute } from '@/lib/model-routes';
import { createProvider } from '@/lib/providers';
import type { ModelRouteInput, ModelRoutePublic, ProviderPublic } from '@/lib/types';
import { UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY } from '../test-helpers';

/**
 * Fixtures for the relay-routing suite (C-ROUTE-RELAY / C-RELAY-LOG / C-ME-MODELS).
 *
 * Everything is built through the production entry points - `createProvider`,
 * `createRoute` - so the tests exercise the same validation and catalog hand-off the
 * console triggers, and no test ever reaches the network: `relay()` takes its `fetch` as
 * an option, and the endpoints get a stubbed global.
 */

/** Fixed clock for route fixtures: 2023-11-14T22:13:20Z. */
export const FIXED_NOW = 1_700_000_000_000;

/** Anthropic provider fixture; `target()` turns it into a pool member. */
export function anthropicProvider(
  name = 'anthropic-main',
  baseUrl = 'https://anthropic.test',
): ProviderPublic {
  return createProvider({ name, protocol: 'anthropic', baseUrl, apiKey: UPSTREAM_ANTHROPIC_KEY });
}

/** OpenAI provider fixture. */
export function openaiProvider(
  name = 'openai-main',
  baseUrl = 'https://openai.test/v1',
): ProviderPublic {
  return createProvider({ name, protocol: 'openai', baseUrl, apiKey: UPSTREAM_OPENAI_KEY });
}

/** One pool member pointing at `provider` and an upstream model id. */
export function target(
  provider: ProviderPublic,
  upstreamModelId: string,
  overrides: { weight?: number; enabled?: boolean } = {},
): { providerId: string; upstreamModelId: string; weight?: number; enabled?: boolean } {
  return { providerId: provider.id, upstreamModelId, ...overrides };
}

/** Create a route through the public API. */
export function makeRoute(input: ModelRouteInput, now: number = FIXED_NOW): ModelRoutePublic {
  return createRoute(input, now);
}

/** A client `Request` shaped the way the SDK sends it. */
export function clientRequest(
  protocol: 'anthropic' | 'openai',
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Request {
  const path = protocol === 'anthropic' ? '/api/v1/messages' : '/api/v1/chat/completions';
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', ...headers },
    body: JSON.stringify(body),
  });
}

/** A JSON upstream answer. */
export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** An error answer with a JSON body. */
export function errorResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A streaming (SSE) upstream answer delivered as the given chunks. */
export function sseResponse(chunks: Array<string | Uint8Array>, status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

/** A streaming answer the test drives byte by byte, so arrival time is observable. */
export interface ControlledStream {
  response: Response;
  /** Enqueue more upstream bytes. */
  push(text: string): void;
  /** End the upstream body. */
  close(): void;
}

/**
 * A streaming upstream answer that only sends what the test pushes.
 *
 * The relay-routing stream tests need to prove *when* a client sees bytes, not just
 * which bytes it eventually sees: `sseResponse` closes immediately, which hides any
 * amount of buffering inside the rewriter.
 */
export function controlledSseResponse(): ControlledStream {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
    },
  });
  const requireController = (): ReadableStreamDefaultController<Uint8Array> => {
    if (!controller) throw new Error('the controlled stream was never started');
    return controller;
  };
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    push(text: string): void {
      requireController().enqueue(encoder.encode(text));
    },
    close(): void {
      requireController().close();
    },
  };
}

/** One chunk from the client stream, or a failure once `idleMs` passes without bytes. */
async function readWithIdleDeadline(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the client received no bytes for ${idleMs}ms`)),
      idleMs,
    );
  });
  try {
    return await Promise.race([reader.read(), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Drain the client stream until `isComplete` holds, failing if the client stalls.
 *
 * A stalled read is the observable symptom of a relay that holds bytes back, so the
 * deadline is the assertion, not a convenience.
 */
export async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  isComplete: (received: string) => boolean,
  idleMs = 2_000,
): Promise<string> {
  const decoder = new TextDecoder();
  let received = '';
  while (!isComplete(received)) {
    const outcome = await readWithIdleDeadline(reader, idleMs);
    if (outcome.done) return received;
    received += decoder.decode(outcome.value);
  }
  return received;
}

/** Remaining client bytes, read to the end of the stream. */
export async function readRest(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<string> {
  const decoder = new TextDecoder();
  let received = '';
  for (;;) {
    const outcome = await readWithIdleDeadline(reader, 2_000);
    if (outcome.done) return received;
    received += decoder.decode(outcome.value);
  }
}

export interface RecordedCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
  headers: Headers;
}

/**
 * A `fetch` stub that answers one response per call and records every request.
 *
 * A value may be a `Response` (replayed once), an `Error` (thrown, i.e. a transport
 * failure) or a function returning a `Response` (for per-call payloads).
 */
export function recordingFetch(
  queue: Array<Response | Error | (() => Response)>,
): ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & {
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const stub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = queue.shift();
    if (raw === undefined) throw new Error('unexpected extra upstream call');
    calls.push({
      url: String(input),
      init: init ?? {},
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      headers: new Headers(init?.headers),
    });
    if (raw instanceof Error) throw raw;
    return typeof raw === 'function' ? raw() : raw;
  });
  return Object.assign(stub, { calls });
}

/** Every `request_logs` row, oldest first. */
export function logRows(): Array<Record<string, unknown>> {
  return queryAll<Record<string, unknown>>(
    'SELECT * FROM request_logs ORDER BY created_at ASC, id ASC',
  );
}

/** Health row of one target, or `undefined` when it never failed. */
export function targetState(
  routeId: string,
  targetId: string,
): Record<string, unknown> | undefined {
  return queryOne<Record<string, unknown>>(
    'SELECT * FROM model_route_state WHERE route_id = ? AND target_id = ?',
    [routeId, targetId],
  );
}

/** The upstream URL path a recorded call went to (for "which target served it"). */
export function calledPaths(calls: RecordedCall[]): string[] {
  return calls.map((call) => call.body.model as string);
}
